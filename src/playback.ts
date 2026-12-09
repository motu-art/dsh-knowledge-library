/** Capture only the selected public player's audio and transcribe it locally. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-experimental-speech-to-text'
import type { Locator, Page } from 'playwright-core'
import { z } from 'zod'
import { KnowledgeError } from './store.ts'
import type { TranscriptSegment } from './transcript.ts'
import type { LearningProgress } from './types.ts'
import { publicPlaybackUrl, videoLink } from './video-links.ts'
import type { PlaybackSource } from './video-source.ts'
import { screenFrame, selectKeyframes } from './keyframes.ts'
import type { ScreenFrame } from './keyframes.ts'

/** Limits and the profile-owned Chromium executable for playback imports. */
export const playbackConfig = z.object({
  executablePath: z.string().min(1),
  maxVideoSeconds: z.number().int().min(1).max(3600).default(1800),
  segmentSeconds: z.number().int().min(5).max(30).default(15),
  overlapSeconds: z.number().min(0).max(2).default(1),
  playbackRate: z.union([z.literal(1), z.literal(1.5)]).default(1.5),
  captureKeyframes: z.boolean().default(true),
  startupTimeoutMs: z.number().int().positive().max(120_000).default(25_000),
  importTimeoutMs: z.number().int().min(60_000).max(7_200_000).default(2_700_000),
})

/** Validated limits for a playback import. */
export type PlaybackConfig = z.infer<typeof playbackConfig>

const SAMPLE_RATE = 16_000
const CAPTURE_HEADER = 44
const SEGMENT_MARGIN_SECONDS = 1
const PLAYER_FINISH_SECONDS = 0.155
const END_MARGIN_SECONDS = 1
const YOUTUBE_AD = '#movie_player.ad-showing, #movie_player.ad-interrupting'
const BILIBILI_PLAYER = '.bpx-player-container video'

/**
 * Record one interval from the requested position of a ready video.
 * @param player - HTMLVideoElement for the selected video.
 * @param seconds - maximum interval in seconds of playback.
 * @param startAt - source position to capture from, or the current position.
 * @param playbackRate - rate relative to the source timeline.
 * @param blockedSelector - platform-specific player state that must interrupt capture.
 * @returns Source-time audio or an indication that capture should reopen the selected video.
 */
export async function recordSegment(player: Locator, seconds: number, startAt?: number, playbackRate = 1, blockedSelector?: string) {
  return player.evaluate(async (node, {seconds, rate, margin, finishMargin, startAt, playbackRate, blockedSelector}) => {
    if (!(node instanceof HTMLVideoElement) || node.mediaKeys) throw Error('The video is unavailable for recording.')
    const video = node as HTMLVideoElement & { captureStream(): MediaStream }
    video.muted = true
    video.pause()
    video.playbackRate = playbackRate
    video.preservesPitch = true
    if (startAt !== undefined && Math.abs(video.currentTime - startAt) > 0.025) video.currentTime = startAt
    if (video.seeking) {
      const pending = new AbortController()
      let deadline: ReturnType<typeof setTimeout> | undefined
      try {
        await new Promise<void>((resolve, reject) => {
          video.addEventListener('seeked', () => { resolve() }, { once: true, signal: pending.signal })
          deadline = setTimeout(() => { reject(Error('The player could not seek to the next segment.')) }, 8000)
        })
      } finally {
        pending.abort()
        clearTimeout(deadline)
      }
    }
    video.pause()
    const start = video.currentTime
    // Stop before the player can advance to the next video.
    const target = (): number => Math.min(video.duration - 0.08, start + seconds)
    if (target() <= start) throw Error('The video has already ended.')
    const stream = video.captureStream()
    try {
      const audioTrack = stream.getAudioTracks()[0]
      if (!audioTrack || audioTrack.readyState !== 'live') throw Error('The player did not supply accessible audio.')
      const audio = new MediaStream([audioTrack])
      const recorder = new MediaRecorder(audio, { mimeType: 'audio/webm;codecs=opus' })
      const chunks: Blob[] = []
      const recording = new Promise<Blob>((resolve, reject) => {
        recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data) }
        recorder.onerror = () => { reject(Error('Audio recording failed.')) }
        recorder.onstop = () => { resolve(new Blob(chunks, { type: recorder.mimeType })) }
      })
      void recording.catch(() => { /* The playback path joins the recorder below or disposes it after a failure. */ })
      const listeners = new AbortController()
      let timer: ReturnType<typeof setTimeout> | undefined
      let frame = 0
      const playerReset = (): boolean => !video.isConnected || video.readyState === HTMLMediaElement.HAVE_NOTHING
      try {
        recorder.start()
        const completed = await new Promise<boolean>((resolve, reject) => {
          const finish = (): void => {
            video.pause()
            resolve(true)
          }
          const watch = (): void => {
            if (video.mediaKeys || blockedSelector && document.querySelector(blockedSelector)) {
              reject(Error('An advertisement or protected stream interrupted the video.'))
              return
            }
            if (playerReset()) resolve(false)
            else if (video.ended || video.currentTime >= target()) finish()
            else frame = requestAnimationFrame(watch)
          }
          const interrupted = (): void => {
            if (playerReset()) resolve(false)
            else reject(Error('Playback was interrupted.'))
          }
          video.addEventListener('seeking', interrupted, { signal: listeners.signal })
          video.addEventListener('error', () => { resolve(false) }, { signal: listeners.signal })
          video.addEventListener('ended', finish, { once: true, signal: listeners.signal })
          const trackStopped = (): void => {
            if (video.ended || video.currentTime >= video.duration - finishMargin) resolve(true)
            else resolve(false)
          }
          audioTrack.addEventListener('mute', trackStopped, { signal: listeners.signal })
          audioTrack.addEventListener('ended', trackStopped, { signal: listeners.signal })
          const rateChanged = (): void => {
            if (video.playbackRate !== playbackRate) reject(Error('The player changed the selected playback rate.'))
          }
          video.addEventListener('ratechange', rateChanged, { signal: listeners.signal })
          timer = setTimeout(() => { resolve(false) }, (seconds / playbackRate + 8) * 1000)
          void video.play().then(watch, error => { if (playerReset()) resolve(false); else reject(error) })
        })
        if (!completed) return { status: 'reset' as const }
        const end = video.currentTime
        const reachedEnd = video.ended || end >= video.duration - finishMargin
        recorder.stop()
        const blob = await recording
        const decoder = new AudioContext()
        try {
          const decoded = await decoder.decodeAudioData(await blob.arrayBuffer())
          if (Math.abs(decoded.duration * playbackRate - (end - start)) > margin) throw Error('Audio timing deviated from the source video.')
          const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * rate), rate)
          const input = offline.createBufferSource()
          input.buffer = decoded
          input.connect(offline.destination)
          input.start()
          const pcm = (await offline.startRendering()).getChannelData(0)
          const wav = new ArrayBuffer(44 + pcm.length * 2)
          const view = new DataView(wav)
          view.setUint32(0, 0x52494646)
          view.setUint32(4, wav.byteLength - 8, true)
          view.setUint32(8, 0x57415645)
          view.setUint32(12, 0x666d7420)
          view.setUint32(16, 16, true)
          view.setUint16(20, 1, true)
          view.setUint16(22, 1, true)
          view.setUint32(24, rate, true)
          view.setUint32(28, rate * 2, true)
          view.setUint16(32, 2, true)
          view.setUint16(34, 16, true)
          view.setUint32(36, 0x64617461)
          view.setUint32(40, pcm.length * 2, true)
          for (let index = 0; index < pcm.length; index++) {
            const sample = Math.max(-1, Math.min(1, pcm[index] ?? 0))
            view.setInt16(44 + index * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true)
          }
          const binary = new Uint8Array(wav)
          const chunks: string[] = []
          for (let index = 0; index < binary.length; index += 4096) {
            chunks.push(String.fromCharCode(...binary.subarray(index, index + 4096)))
          }
          return { status: 'recorded' as const, start, end, reachedEnd, wav: btoa(chunks.join('')) }
        } finally { await decoder.close() }
      } finally {
        listeners.abort()
        clearTimeout(timer)
        cancelAnimationFrame(frame)
        video.pause()
        if (recorder.state !== 'inactive') recorder.stop()
      }
    } finally { stream.getTracks().forEach(track => { track.stop() }) }
  }, { seconds, rate: SAMPLE_RATE, margin: SEGMENT_MARGIN_SECONDS, finishMargin: PLAYER_FINISH_SECONDS, startAt, playbackRate, blockedSelector })
}

async function selectPlayer(page: Page, source: PlaybackSource, timeout: number, signal: AbortSignal): Promise<Locator> {
  if (source.kind === 'youtube') return page.locator('video.html5-main-video')
  if (source.kind === 'bilibili') return page.locator(BILIBILI_PLAYER)
  const stop = Date.now() + timeout
  while (Date.now() < stop) {
    signal.throwIfAborted()
    const frames = page.frames().filter(frame => frame === page.mainFrame() || publicPlaybackUrl(frame.url()))
    const candidates = (await Promise.all(frames.map(frame => frame.locator('video:visible').all()))).flat()
    if (candidates.length === 1) return candidates[0]!
    if (candidates.length > 1) {
      throw new KnowledgeError('playback-multiple-videos', 'Open the desired player or its direct MP4 link separately.')
    }
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  throw new KnowledgeError('playback-no-video', 'This page did not expose a playable video. Try the original player or its MP4 link.')
}

async function assertSelectedPage(page: Page, source: PlaybackSource, openedUrl: string): Promise<void> {
  const location = page.url()
  if (source.kind === 'youtube' || source.kind === 'bilibili') {
    if (videoLink(location)?.url !== source.url) {
      throw new KnowledgeError('playback-source-changed', 'The player navigated away from the selected video.')
    }
  } else if (location !== openedUrl) {
    throw new KnowledgeError('playback-source-changed', 'The player navigated away from the selected video page.')
  }
  if (source.kind !== 'bilibili') return
  const correctPart = await page.evaluate(({ bvid, part }) => {
    const state = (window as Window & { __INITIAL_STATE__?: {
      bvid?: string; cid?: number; p?: number;
      videoData?: { bvid?: string; pages?: { page: number; cid: number }[] }
    } }).__INITIAL_STATE__
    const expected = state?.videoData?.pages?.find(row => row.page === part)
    return (state?.videoData?.bvid ?? state?.bvid) === bvid && state?.p === part
      && expected !== undefined && expected.cid === state.cid
  }, { bvid: source.bvid, part: source.part })
  if (!correctPart) throw new KnowledgeError('playback-part-mismatch', 'The Bilibili player did not confirm the requested part. Open that part and copy its address.')
}

/**
 * Transcribe a public video and retain useful screen frames with the original timestamps.
 * @param ctx - profile with the speech recognition service.
 * @param source - canonical location and video identity selected during queue admission.
 * @param config - validated browser and resource settings.
 * @param signal - cancellation of the import.
 * @param progress - observer of the title and processed source positions.
 * @returns Audible speech and representative screen frames on the source timeline.
 */
export async function transcribePlayback(
  ctx: Context, source: PlaybackSource, config: PlaybackConfig, signal: AbortSignal, progress?: (position: LearningProgress) => void,
): Promise<{ transcript: TranscriptSegment[]; keyframes: ScreenFrame[] }> {
  const speech = ctx.get('speechToText')
  const provider = speech?.snapshot().providers.find(item => item.location === 'host-local'
    && (item.preparation.phase === 'ready' || item.preparation.phase === 'standby'))
  if (!speech || !provider) throw new KnowledgeError('local-asr-required', 'Prepare a local speech recognition provider before importing a video by playback.')
  signal.throwIfAborted()
  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({
    executablePath: config.executablePath, headless: true, chromiumSandbox: true, timeout: config.startupTimeoutMs,
  }).catch((error: unknown) => {
    signal.throwIfAborted()
    throw new KnowledgeError('playback-browser-unavailable', 'The configured Chromium browser could not start. Check its executable path.', { cause: error })
  })
  let closing: Promise<void> | undefined
  const close = (): Promise<void> => closing ??= browser.close()
  const abort = (): void => { void close().catch(() => { /* The importing task waits for the same cleanup. */ }) }
  signal.addEventListener('abort', abort, { once: true })
  try {
    signal.throwIfAborted()
    const page = await browser.newPage({ acceptDownloads: false, serviceWorkers: 'block' })
    const blockedSelector = source.kind === 'youtube' ? YOUTUBE_AD : undefined
    if (source.kind === 'web' || source.kind === 'mp4') {
      await page.route('**/*', route => publicPlaybackUrl(route.request().url()) ? route.fallback() : route.abort())
    }
    let openedUrl: string | undefined
    async function openPlayer(seconds = 0) {
      signal.throwIfAborted()
      const watch = new URL(source.url)
      if (seconds >= 1 && (source.kind === 'youtube' || source.kind === 'bilibili')) {
        watch.searchParams.set('t', String(Math.floor(seconds)))
      }
      await page.goto(watch.href, { waitUntil: 'domcontentloaded', timeout: config.startupTimeoutMs })
      if (!publicPlaybackUrl(page.url()) || (source.kind === 'mp4' || source.kind === 'web') && new URL(page.url()).origin !== watch.origin) {
        throw new KnowledgeError('playback-source-changed', 'The address redirected to a different website. Open the final video page and copy that link.')
      }
      openedUrl ??= page.url()
      const player = await selectPlayer(page, source, config.startupTimeoutMs, signal)
      await player.waitFor({ state: 'attached', timeout: config.startupTimeoutMs })
      await player.evaluate(node => {
        if (node instanceof HTMLVideoElement) {
          node.muted = true
          node.pause()
          if (node.networkState === HTMLMediaElement.NETWORK_EMPTY) node.load()
        }
      })
      const ready = () => player.evaluate(async (node, timeout) => {
        if (!(node instanceof HTMLVideoElement)) return null
        if (node.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || node.seeking) {
          await new Promise<void>(resolve => {
            const listeners = new AbortController()
            const finish = (): void => {
              if (node.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || node.seeking) return
              clearTimeout(timer)
              listeners.abort()
              resolve()
            }
            const timer = setTimeout(() => { listeners.abort(); resolve() }, timeout)
            node.addEventListener('loadeddata', finish, { signal: listeners.signal })
            node.addEventListener('seeked', finish, { signal: listeners.signal })
            node.addEventListener('canplay', finish, { signal: listeners.signal })
          })
        }
        if (node.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || node.seeking || node.mediaKeys || !Number.isFinite(node.duration)) return null
        return { duration: node.duration, src: node.currentSrc, title: node.ownerDocument.title }
      }, config.startupTimeoutMs)
      const media = await ready()
      await assertSelectedPage(page, source, openedUrl)
      if (!media?.duration || media.duration <= 0 || (blockedSelector && await page.locator(blockedSelector).count())) {
        throw new KnowledgeError('playback-unavailable', 'The selected video could not be recorded. Open its public player and check that it can play.')
      }
      return { player, media, ready }
    }

    let capture = await openPlayer()
    const duration = capture.media.duration
    if (duration > config.maxVideoSeconds) throw new KnowledgeError('playback-duration', `Playback import accepts videos up to ${config.maxVideoSeconds} seconds. Use a timestamped publisher transcript for a longer video.`)
    const title = (await page.title()).replace(/ - YouTube$|_哔哩哔哩_bilibili$/, '').slice(0, 160)
    progress?.({ title, seconds: 0, duration })
    const transcript: TranscriptSegment[] = []
    const frames: ScreenFrame[] = []
    const checkCapture = async (): Promise<void> => {
      await assertSelectedPage(page, source, openedUrl ?? source.url)
      if (source.kind !== 'mp4' && source.kind !== 'web') return
      const actual = await capture.player.evaluate(node => node instanceof HTMLVideoElement ? node.currentSrc : '')
      if (actual !== capture.media.src) throw new KnowledgeError('playback-source-changed', 'The page changed the selected video while recording.')
    }
    for (let next = 0; next < duration - 0.15;) {
      signal.throwIfAborted()
      await capture.ready()
      await checkCapture()
      let segment = await recordSegment(capture.player, config.segmentSeconds, next, config.playbackRate, blockedSelector)
      if (segment.status === 'reset' || Math.abs(segment.start - next) > 0.25) {
        const reopened = await openPlayer(next)
        if (Math.abs(reopened.media.duration - duration) > 0.25
          || ((source.kind === 'mp4' || source.kind === 'web') && reopened.media.src !== capture.media.src)) {
          throw new KnowledgeError('playback-source-changed', 'The video changed when the player was reopened.')
        }
        capture = reopened
        segment = await recordSegment(capture.player, config.segmentSeconds, next, config.playbackRate, blockedSelector)
        if (segment.status === 'reset') throw new KnowledgeError('playback-unavailable', 'The video capture stopped again while resuming this segment.')
      }
      const { start, end, reachedEnd, wav } = segment
      await checkCapture()
      const maxAudioBytes = CAPTURE_HEADER + (config.segmentSeconds + 2) * SAMPLE_RATE * 2
      if (!Number.isFinite(start) || Math.abs(start - next) > 0.25
        || !Number.isFinite(end) || end <= start || end > Math.ceil(duration)
        || wav.length > Math.ceil(maxAudioBytes / 3) * 4) {
        throw new KnowledgeError('playback-timeline', 'Playback changed the source timeline. Retry the video or supply a publisher transcript.', {
          cause: new Error(JSON.stringify({ requested: next, start, end, duration, audioCharacters: wav.length })),
        })
      }
      const audio = Buffer.from(wav, 'base64')
      const spec = speech.resolve({ audio, providerId: provider.id, language: 'auto' })
      if (spec.provider.info.location !== 'host-local') throw new KnowledgeError('local-asr-required', 'Prepare a local speech recognition provider before importing a video by playback.')
      if (config.captureKeyframes) {
        const frame = await capture.player.evaluate(screenFrame)
        if (frame && Math.abs(frame.seconds - end) <= 1) selectKeyframes(frames, frame)
      }
      const result = await speech.transcribe(spec, signal)
      progress?.({ title, seconds: Math.min(duration, end), duration })
      if (result.text.trim()) transcript.push({ seconds: Math.floor(start), text: result.text.trim().slice(0, 1600) })
      if (end >= duration - PLAYER_FINISH_SECONDS) break
      if (reachedEnd) {
        if (duration - end <= END_MARGIN_SECONDS) break
        throw new KnowledgeError('playback-timeline', 'The video ended before the source timeline was complete.')
      }
      const overlapStart = end - config.overlapSeconds
      const seekable = await capture.player.evaluate((node, seconds) => {
        if (!(node instanceof HTMLVideoElement)) return false
        for (let index = 0; index < node.seekable.length; index++) {
          if (node.seekable.start(index) <= seconds && node.seekable.end(index) >= seconds) return true
        }
        return false
      }, overlapStart)
      next = seekable ? overlapStart : end
      if (next <= start) throw new KnowledgeError('playback-timeline', 'Playback did not advance. Retry the video or supply a publisher transcript.')
    }
    return { transcript, keyframes: frames }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof KnowledgeError) throw error
    throw new KnowledgeError('playback-unavailable', 'The video playback or local transcription could not be completed. Try a public video or a publisher transcript.', { cause: error })
  } finally {
    signal.removeEventListener('abort', abort)
    await close()
  }
}
