/** USB transport and foreground-checked playback controls for local Android studies. */
import { execFile, spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { z } from 'zod'
import { KnowledgeError } from './store.ts'
import { channelsHomeSearch, channelsLabelMatches, channelsPlayerCaptionMatches, channelsPoint, channelsQueryMatches, channelsSearchControls, channelsSearchResults, channelsSearchScreen, mergeChannelsCandidates, refreshedChannelsCandidates, sameChannelsSearchCandidate, type ChannelsSearchScreen } from './channels-search.ts'
import { douyinCitationUrl } from './video-links.ts'
import type { PhonePlatform } from './types.ts'

const adb = promisify(execFile)
const douyin = 'com.ss.android.ugc.aweme'
const channels = 'com.tencent.mm'
const channelsSearchPage = channels + '/.plugin.webview.ui.tools.fts.MMFTSSearchTabWebViewUI'
const channelsHome = channels + '/.plugin.finder.ui.FinderHomeAffinityUI'
/** Application ID shared by the capture service and Douyin instrumentation. */
export const assistantPackage = 'art.motu.knowledgecapture'
const clipboardActivity = assistantPackage + '/.ClipboardActivity'
/** Instrumentation installed on the authorized phone for Douyin player controls. */
export const douyinInspection = assistantPackage + '/.DouyinInspection'
const maximumAudio = 3 * 16000 * 2
const captureConsentWindow = 90_000
const channelsMaxCandidates = 8
const channelsMaxResultSwipes = 4

/** Local USB device and study limits configured by the profile owner. */
export const androidStudyConfig = z.object({
  adbPath: z.string().min(1).optional(),
  serial: z.string().regex(/^[a-zA-Z0-9._-]+$/).optional(),
  channelsPlayerPath: z.string().refine(isAbsolute, 'Use an absolute path to the Channels player reader').optional(),
  sampleSeconds: z.number().int().min(3).max(15).default(6),
  clipSeconds: z.number().int().min(6).max(150).default(24),
}).refine(value => value.clipSeconds >= value.sampleSeconds, 'clipSeconds must be at least sampleSeconds')

/** Validated local Android settings. */
export type AndroidStudyConfig = z.infer<typeof androidStudyConfig> & { adbPath: string; serial: string }

type Point = readonly [x: number, y: number]
const nodeSchema = z.object({
  label: z.string().max(220),
  id: z.string().max(220),
  center: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]),
  editable: z.boolean(),
})
type Node = z.infer<typeof nodeSchema>

function shareButton(row: Node): boolean {
  return /^分享(?:[\d，,： :]|$)/.test(row.label) || row.label === '分享此视频'
}

function copyButton(row: Node): boolean {
  return row.label === '复制链接' || row.label === '分享链接'
}

function videoResults(nodes: Node[]): { target: Point; title: string }[] {
  const results: { target: Point; title: string }[] = []
  let duration: Node | undefined
  for (const row of nodes) {
    if (/^\d{1,3}:\d{2}(?::\d{2})?$/.test(row.label)) duration = row
    if (!row.id.endsWith('/desc')) continue
    if (duration && duration.center[1] < row.center[1] && row.label.trim()) {
      results.push({ target: duration.center, title: row.label })
    }
    duration = undefined
  }
  return results.length ? results : nodes.filter(row => /^视频[：,，]|^视频时长/.test(row.label))
    .map(row => ({ target: row.center, title: row.label }))
}

/** Identity and visible description of the current video. */
export interface PhoneVideo {
  key: string
  title: string
  author?: string
}

const channelsCardSchema = z.object({
  key: z.string().min(1).max(160),
  title: z.string().min(1).max(160),
  author: z.string().max(160),
  captionY: z.number().min(0.077).max(0.205),
  toolbar: z.array(z.number().int().min(0).max(255)).length(192),
})
type ChannelsCard = z.infer<typeof channelsCardSchema>

/**
 * Compare native video identity or overlapping caption reads from the same author.
 * @param first - stable player reading at recording admission.
 * @param current - current player reading from the same app.
 * @returns Whether the readings identify the same video.
 */
export function samePhoneVideo(first: PhoneVideo, current: PhoneVideo): boolean {
  if (first.key === current.key) return !first.author || !current.author || first.author === current.author
  if (!first.author || first.author !== current.author) return false
  const overlap = Math.max(8, Math.ceil(Math.min(first.key.length, current.key.length) * 0.62))
  for (let index = 0; index + overlap <= first.key.length; index++) {
    if (current.key.includes(first.key.slice(index, index + overlap))) return true
  }
  return false
}

/**
 * Check that the same Channels card and its visible controls stayed in place between reads.
 * @param first - first screenshot read after the swipe.
 * @param next - later screenshot read from the foreground player.
 * @returns Whether the same card is stationary in both readings.
 */
export function sameSettledChannelsCard(first: ChannelsCard, next: ChannelsCard): boolean {
  if (!samePhoneVideo(first, next) || Math.abs(first.captionY - next.captionY) > 0.009) return false
  const difference = first.toolbar.reduce((sum, pixel, index) => sum + Math.abs(pixel - next.toolbar[index]!), 0)
  return difference <= first.toolbar.length * 12
}

/** Keeps one confirmed candidate through a single OCR miss between matching player reads. */
export class ChannelsCardCheck {
  private candidate: ChannelsCard | undefined
  private missed = false

  /**
   * @param card - player identity read from the current screenshot, when available.
   * @param previous - last recorded video when checking after a swipe.
   * @returns The settled player only after two matching reads of an eligible card.
   */
  observe(card: ChannelsCard | undefined, previous: PhoneVideo | undefined): PhoneVideo | undefined {
    if (card && previous && samePhoneVideo(previous, card)) {
      this.candidate = undefined
      this.missed = false
      return undefined
    }
    if (!card) {
      if (this.missed) this.candidate = undefined
      this.missed = true
      return undefined
    }
    const settled = this.candidate && sameSettledChannelsCard(this.candidate, card)
    this.candidate = card
    this.missed = false
    if (settled) return card
  }
}

/** Owns one USB forwarding rule and the foreground controls that use it. */
export class AndroidDevice {
  private port: number | undefined
  private inspectionPort: number | undefined
  private inspectionExit: Promise<void> | undefined
  private captureActive = false
  private captureStarted = false
  private openedSearchPlayer = false
  private searchTitles: string[] = []
  private channelsQuery: string | undefined
  private channelsCandidates: ReturnType<typeof channelsSearchResults> = []
  private channelsCaptureUser: string | undefined

  /**
   * @param config - the configured physically attached Android device.
   * @param platform - the app selected for system playback capture.
   */
  constructor(private readonly config: AndroidStudyConfig, private readonly platform: PhonePlatform = 'douyin') {}

  private async command(args: string[], signal: AbortSignal, maxBuffer = 1_000_000): Promise<Buffer> {
    try {
      const result = await adb(this.config.adbPath, ['-s', this.config.serial, ...args],
        { encoding: 'buffer', timeout: 12_000, maxBuffer, signal })
      return result.stdout
    } catch (error) {
      signal.throwIfAborted()
      throw new KnowledgeError('android-command-failed', 'Check the USB connection and allow debugging on the selected phone.', { cause: error })
    }
  }

  /** @param signal - lifetime of the locally authorized study. */
  async open(signal: AbortSignal): Promise<void> {
    if (this.platform === 'wechat-channels') await this.requireChannelsCaptureProfile(signal)
    if (this.captureActive) return
    if (this.platform === 'wechat-channels' && !this.config.channelsPlayerPath) {
      throw new KnowledgeError('channels-player-required', 'Configure the local Channels player reader before starting the study.')
    }
    const output = (await this.command(['devices', '-l'], signal)).toString()
    const device = output.split('\n').find(line => line.trim().split(/\s+/)[0] === this.config.serial)
    if (!device || !/\sdevice\s+usb:/.test(device)) {
      throw new KnowledgeError('android-usb-required', 'Connect and authorize the configured Android phone over USB.')
    }
    await this.foreground(signal)
    this.port = await this.forward('motu_knowledge_audio', signal)
    if (this.platform === 'wechat-channels') {
      const granted = (await this.audio('status', signal)).toString()
      if (granted !== channels) throw new KnowledgeError('android-capture-source-mismatch', 'Authorize WeChat Channels playback capture in the Motu companion.')
      this.captureActive = true
      return
    }
    // Starting Instrumentation stops its target app, including any existing capture service.
    await this.openInspection(signal)
    await this.command(['shell', 'am', 'start', '-W', '-n', assistantPackage + '/.CaptureActivity'], signal)
    await this.waitForDouyinCapture(signal)
  }

  private async waitForDouyinCapture(signal: AbortSignal): Promise<void> {
    const timeout = AbortSignal.timeout(captureConsentWindow)
    const scope = AbortSignal.any([signal, timeout])
    try {
      while (!this.captureActive) {
        try {
          const granted = (await this.audio('status', scope)).toString()
          if (granted !== douyin) throw new KnowledgeError('android-capture-source-mismatch', 'Choose Douyin playback capture in the Motu companion.')
          this.captureActive = true
        } catch (error) {
          if (!(error instanceof KnowledgeError) || error.code !== 'android-capture-unavailable') throw error
          await delay(500, undefined, { signal: scope })
        }
      }
      for (;;) {
        try {
          await this.foreground(scope)
          return
        } catch (error) {
          if (!(error instanceof KnowledgeError) || error.code !== 'douyin-not-in-foreground') throw error
          await delay(500, undefined, { signal: scope })
        }
      }
    } catch (error) {
      signal.throwIfAborted()
      if (!timeout.aborted) throw error
      if (this.captureActive) throw new KnowledgeError('douyin-not-in-foreground', 'Return to Douyin after approving capture.')
      throw new KnowledgeError('android-capture-consent-timeout', 'Start the study again and approve Douyin playback capture on the phone.')
    }
  }

  private async openInspection(signal: AbortSignal): Promise<void> {
    this.inspectionPort = await this.forward('motu_knowledge_douyin_ui', signal)
    const child = spawn(this.config.adbPath, ['-s', this.config.serial, 'shell', 'am', 'instrument', '-w', douyinInspection], { stdio: 'ignore' })
    this.inspectionExit = new Promise(resolve => {
      child.once('error', () => { resolve() })
      child.once('close', () => { resolve() })
    })
    let problem: unknown
    for (let attempt = 0; attempt < 12; attempt++) {
      try {
        await this.exchange(this.inspectionPort, 'status', signal)
        return
      } catch (error) {
        signal.throwIfAborted()
        problem = error
        await delay(350, undefined, { signal })
      }
    }
    throw new KnowledgeError('android-inspection-unavailable', 'Check the Motu companion connection and start the Douyin study again.', { cause: problem })
  }

  private async forward(name: string, signal: AbortSignal): Promise<number> {
    const value = (await this.command(['forward', 'tcp:0', 'localabstract:' + name], signal)).toString().trim()
    if (!/^\d{1,5}$/.test(value)) throw new KnowledgeError('android-forward-failed', 'ADB did not report a USB capture port.')
    return Number(value)
  }

  /** Close the capture grant and remove this study's USB forwarding rule. */
  async close(): Promise<void> {
    const port = this.port
    try {
      if (this.captureActive && (this.platform === 'douyin' || this.captureStarted)) {
        await this.audio('stop', AbortSignal.timeout(3000))
      }
    } finally {
      this.port = undefined
      const cleanup = AbortSignal.timeout(12_000)
      try {
        await this.closeInspection(cleanup)
      } finally {
        if (port !== undefined) await this.command(['forward', '--remove', 'tcp:' + port], cleanup)
      }
    }
  }

  private async closeInspection(signal: AbortSignal): Promise<void> {
    const port = this.inspectionPort
    if (port === undefined) return
    this.inspectionPort = undefined
    const stopAssistant = () => this.command(['shell', 'am', 'force-stop', assistantPackage], signal)
    try {
      if (this.captureActive) {
        await this.exchange(port, 'stop', AbortSignal.any([signal, AbortSignal.timeout(3000)])).catch(stopAssistant)
      } else {
        // Close a pending authorization activity so a late approval cannot start capture.
        await stopAssistant()
      }
      const exit = this.inspectionExit
      if (exit && !await Promise.race([exit.then(() => true), delay(1250, false, { signal })])) {
        await stopAssistant()
      }
    } finally {
      this.inspectionExit = undefined
      await this.command(['forward', '--remove', 'tcp:' + port], signal)
    }
  }

  /**
   * Read a bounded response from the authorized playback recorder.
   * @param request - ASCII command of the companion protocol.
   * @param signal - cancellation until the packet is read.
   * @returns The response payload.
   */
  async audio(request: string, signal: AbortSignal): Promise<Buffer> {
    const port = this.port
    if (port === undefined) throw new KnowledgeError('android-capture-unavailable', 'Open and authorize Motu 手机采集 on the phone.')
    if (request === 'begin') {
      if (this.platform === 'wechat-channels') await this.requireChannelsCaptureProfile(signal)
      this.captureStarted = true
    }
    try {
      return await this.exchange(port, request, signal)
    } catch (error) {
      signal.throwIfAborted()
      throw new KnowledgeError('android-capture-unavailable', 'Motu 手机采集 stopped returning playback audio.', { cause: error })
    }
  }

  /** Inspect the open Channels player and current permission without recording or navigating.
   * @param signal - cancellation of the local checks.
   * @returns Visible player title and whether the phone is authorized for Channels capture.
   */
  async inspectChannels(signal: AbortSignal): Promise<{ title: string; capture: 'ready' | 'permission-required' | 'wrong-source' }> {
    const { title } = await this.settledChannelsCard(undefined, signal)
    const port = await this.forward('motu_knowledge_audio', signal)
    try {
      const status = (await this.exchange(port, 'status', signal)).toString()
      return { title, capture: status === channels ? 'ready' : 'wrong-source' }
    } catch (error) {
      signal.throwIfAborted()
      return { title, capture: 'permission-required' }
    } finally {
      await this.command(['forward', '--remove', 'tcp:' + port], AbortSignal.timeout(5000))
    }
  }

  private async exchange(port: number, request: string, signal: AbortSignal): Promise<Buffer> {
    signal.throwIfAborted()
    const body = Buffer.from(request, 'ascii')
    const packet = Buffer.alloc(2 + body.length)
    packet.writeUInt16BE(body.length)
    body.copy(packet, 2)
    const socket = connect({ host: '127.0.0.1', port, signal })
    const chunks: Buffer[] = []
    let total = 0
    try {
      socket.setTimeout(4000, () => socket.destroy(Error('Capture read timed out')))
      socket.once('connect', () => socket.write(packet))
      for await (const chunk of socket) {
        total += chunk.length
        if (total > maximumAudio + 4) throw Error('Invalid Android capture packet size')
        chunks.push(chunk)
      }
      const response = Buffer.concat(chunks, total)
      if (total < 4 || response.readUInt32BE(0) !== total - 4) throw Error('Capture response was incomplete')
      return response.subarray(4)
    } finally {
      socket.destroy()
    }
  }

  private async focusedAndroidActivity(signal: AbortSignal) {
    const values = (await this.command(['shell', 'dumpsys', 'activity', 'activities'], signal)).toString()
    const top = values.split('\n').filter(line => /mResumedActivity|topResumedActivity|mTopResumedActivity/.test(line)).findLast(line => line.includes('ActivityRecord'))
    const match = top?.match(/\su(\d+)\s+([\w.]+\/[\w.$]+)\s/)
    return { user: match?.[1], component: match?.[2] }
  }

  private async focusedActivity(signal: AbortSignal): Promise<string | undefined> {
    return (await this.focusedAndroidActivity(signal)).component
  }

  private async requireChannelsCaptureProfile(signal: AbortSignal): Promise<void> {
    const { user, component } = await this.focusedAndroidActivity(signal)
    if (!component?.startsWith(channels + '/')) return
    if (this.channelsCaptureUser === undefined) {
      const owner = (await this.command(['shell', 'am', 'get-current-user'], signal)).toString().trim()
      if (!/^\d+$/.test(owner)) throw new KnowledgeError('channels-profile-unverified', 'Could not verify the Android profile. Reconnect the phone and open the main WeChat app.')
      this.channelsCaptureUser = owner
    }
    if (user !== this.channelsCaptureUser) {
      throw new KnowledgeError('channels-cloned-wechat', '当前视频在微信分身或另一 Android 空间。请切换到与「Motu 手机采集」同一空间的主微信，再打开视频号。')
    }
  }

  private async channelsSearchForeground(signal: AbortSignal): Promise<boolean> {
    const activities = (await this.command(['shell', 'dumpsys', 'activity', 'activities'], signal)).toString()
    const active = activities.split('\n').find(line => /(?:mResumedActivity|topResumedActivity|mTopResumedActivity):/.test(line))
    const focused = active?.match(/ActivityRecord\{(\w+)\s+\w+\s+(\S+)\s+.*?\bt(\d+)\}/)
    if (focused?.[2] !== channelsSearchPage) return false
    const history = [...activities.matchAll(/Hist #\d+: ActivityRecord\{(\w+)\s+\w+\s+(\S+)\s+.*?\bt(\d+)\}/g)]
    const inTask = history.filter(entry => entry[3] === focused[3])
    const index = inTask.findIndex(entry => entry[1] === focused[1])
    return index >= 0 && inTask[index + 1]?.[2] === channelsHome
  }

  private async foreground(signal: AbortSignal): Promise<void> {
    const component = await this.focusedActivity(signal)
    if (this.platform === 'wechat-channels') {
      if (!component || !/^com\.tencent\.mm\/[^ ]*\.finder\.[^ ]*Finder(?:HomeAffinity|ShareFeedRel|FeedDetail|Video|FullScreen)\w*UI$/.test(component)) {
        throw new KnowledgeError('channels-not-in-foreground', 'Open a public video in WeChat Channels and keep its player on screen.')
      }
      return
    }
    if (!component?.startsWith(douyin + '/')) {
      throw new KnowledgeError('douyin-not-in-foreground', 'Unlock the phone and return to Douyin before continuing.')
    }
  }

  private async tap(target: Point, signal: AbortSignal): Promise<void> {
    await this.foreground(signal)
    await this.command(['shell', 'input', 'tap', ...target.map(String)], signal)
  }

  private async ownScreen(signal: AbortSignal): Promise<Node[]> {
    await this.foreground(signal)
    let value = await this.inspectionNodes(signal)
    for (let attempt = 0; attempt < 5 && value === 'unavailable'; attempt++) {
      await delay(250, undefined, { signal })
      await this.foreground(signal)
      value = await this.inspectionNodes(signal)
    }
    if (value === 'unavailable') throw new KnowledgeError('android-screen-unavailable', 'Wait for the Douyin player to finish loading and try again.')
    try {
      return z.array(nodeSchema).max(90).parse(JSON.parse(value))
    } catch (error) {
      throw new KnowledgeError('android-screen-unavailable', 'The phone returned an invalid Douyin view.', { cause: error })
    }
  }

  private async inspectionNodes(signal: AbortSignal): Promise<string> {
    if (this.inspectionPort === undefined) throw new KnowledgeError('android-inspection-unavailable', 'Start the USB inspection companion.')
    try {
      const response = (await this.exchange(this.inspectionPort, 'nodes', signal)).toString()
      if (response === 'disconnected') throw Error('Android disconnected the inspection companion')
      return response
    } catch (error) {
      signal.throwIfAborted()
      throw new KnowledgeError('android-inspection-unavailable', 'The USB inspection companion stopped while reading Douyin.', { cause: error })
    }
  }

  /** List visible public video results for a Douyin query.
   * @param query - search words supplied by the Agent or user.
   * @param signal - cancellation before the next phone action.
   * @returns Candidate titles in their visible order.
   */
  async searchTopic(query: string, signal: AbortSignal): Promise<string[]> {
    if (this.platform === 'wechat-channels') return this.searchChannels(query, signal)
    this.searchTitles = []
    const nodes = await this.searchScreen(signal)
    const search = nodes.find(row => row.label === '搜索' || row.label === '搜索，按钮')
    if (!search) throw new KnowledgeError('douyin-search-unavailable', 'Return to Douyin Home or its search screen.')
    const existing = nodes.find(row => row.editable)
    await this.tap(existing?.center ?? search.center, signal)
    await delay(450, undefined, { signal })
    const field = (await this.ownScreen(signal)).find(row => row.editable)
    if (!field) throw new KnowledgeError('douyin-search-unavailable', 'Douyin did not expose a search field.')
    await this.tap(field.center, signal)
    if (field.label.trim()) {
      await this.command(['shell', 'input', 'keyevent', 'KEYCODE_MOVE_END',
        ...Array.from({ length: field.label.length }, () => 'KEYCODE_DEL')], signal)
    }
    await this.command(['shell', 'am', 'start', '-W', '-n', clipboardActivity, '--es', 'clipboard', 'topic',
      '--es', 'topic', Buffer.from(query).toString('base64url')], signal)
    await delay(650, undefined, { signal })
    await this.foreground(signal)
    await this.command(['shell', 'input', 'keyevent', 'KEYCODE_PASTE'], signal)
    const prepared = await this.ownScreen(signal)
    if (!prepared.some(row => row.editable && row.label.includes(query))) {
      throw new KnowledgeError('douyin-search-unavailable', 'Douyin did not accept the query in its search field.')
    }
    const submit = prepared.find(row => row.label === '搜索')
    if (!submit) throw new KnowledgeError('douyin-search-unavailable', 'Douyin did not expose its search submission control.')
    await this.tap(submit.center, signal)
    let selectedVideos = false
    for (let attempt = 0; attempt < 14; attempt++) {
      await delay(350, undefined, { signal })
      const rows = await this.ownScreen(signal)
      const videos = rows.find(row => row.label === '视频' && row.id === 'android:id/text1')
      if (!videos || !rows.some(row => row.label === '综合' && row.id === 'android:id/text1')
        || !rows.some(row => row.editable && row.label.trim() === query)) continue
      if (!selectedVideos) {
        await this.tap(videos.center, signal)
        selectedVideos = true
        continue
      }
      const titles = [...new Set(videoResults(rows).map(row => row.title))].slice(0, 5)
      if (titles.length > 0) {
        this.searchTitles = titles
        return titles
      }
    }
    return []
  }

  private async guardChannelsSearch(signal: AbortSignal): Promise<void> {
    if (!await this.channelsSearchForeground(signal)) {
      throw new KnowledgeError('channels-search-unavailable', 'Open WeChat Channels Home to search its public videos.')
    }
  }

  private async readChannelsSearch(signal: AbortSignal) {
    await this.guardChannelsSearch(signal)
    const data = await this.command(['exec-out', 'screencap', '-p'], signal, 5_000_000)
    await this.guardChannelsSearch(signal)
    return channelsSearchScreen.parse(await this.readChannels(data, signal, 'search'))
  }

  private async channelsSearchTap(point: Point, signal: AbortSignal): Promise<void> {
    await this.guardChannelsSearch(signal)
    await this.command(['shell', 'input', 'tap', ...point.map(String)], signal)
  }

  private async returnToChannelsSearch(signal: AbortSignal): Promise<void> {
    if (!this.openedSearchPlayer) return
    await this.foreground(signal)
    await this.command(['shell', 'input', 'keyevent', 'KEYCODE_BACK'], signal)
    this.openedSearchPlayer = false
    await delay(450, undefined, { signal })
  }

  private async openChannelsSearch(signal: AbortSignal): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (await this.focusedActivity(signal) !== channelsHome) break
      const image = await this.screenshot(signal)
      if (await this.focusedActivity(signal) !== channelsHome) break
      const homepage = channelsSearchScreen.parse(await this.readChannels(image, signal, 'search'))
      const search = channelsHomeSearch(homepage)
      if (search && await this.focusedActivity(signal) === channelsHome) {
        await this.command(['shell', 'input', 'tap', ...search.map(String)], signal)
        await delay(1200, undefined, { signal })
        return
      }
      await delay(300, undefined, { signal })
    }
    throw new KnowledgeError('channels-search-unavailable', 'Open the recommendation tab in WeChat Channels Home.')
  }

  private async searchChannels(query: string, signal: AbortSignal): Promise<string[]> {
    await this.requireChannelsCaptureProfile(signal)
    const priorQuery = this.channelsQuery
    const prior = this.channelsCandidates
    this.channelsCandidates = []
    this.channelsQuery = undefined
    await this.returnToChannelsSearch(signal)
    if (await this.focusedActivity(signal) === channelsHome) await this.openChannelsSearch(signal)
    const first = await this.loadChannelsResults(query, priorQuery && !channelsQueryMatches(priorQuery, query) ? prior : [], signal)
    if (!first) return []
    let { screen, candidates } = first
    for (let swipe = 0; swipe < channelsMaxResultSwipes && candidates.length < channelsMaxCandidates; swipe++) {
      const next = await this.scrollChannelsResults(query, screen, 'older', signal)
      if (!next) break
      screen = next
      candidates = mergeChannelsCandidates(candidates, channelsSearchResults(screen))
    }
    this.channelsQuery = query
    this.channelsCandidates = candidates.slice(0, channelsMaxCandidates)
    return this.channelsCandidates.map(row => row.author ? `${row.title} · ${row.author}` : row.title)
  }

  private async loadChannelsResults(query: string, prior: typeof this.channelsCandidates, signal: AbortSignal) {
    const page = await this.readChannelsSearch(signal)
    const { submit, field } = channelsSearchControls(page)
    if (!submit) throw new KnowledgeError('channels-search-field-unavailable', 'The Channels search field could not be verified.')
    const preceding = field && !channelsQueryMatches(field.text, query) ? channelsSearchResults(page) : []
    preceding.push(...prior)
    const [, fieldY] = channelsPoint(submit, page)
    await this.channelsSearchTap([Math.round(page.width * .23), fieldY], signal)
    await this.guardChannelsSearch(signal)
    await this.command(['shell', 'input', 'keyevent', 'KEYCODE_MOVE_END',
      ...Array.from({ length: Math.min(100, (field?.text.length ?? 0) + 4) }, () => 'KEYCODE_DEL')], signal)
    if (/^[A-Za-z0-9 ]+$/.test(query)) {
      await this.command(['shell', 'input', 'text', query.replaceAll(' ', '%s')], signal)
    } else {
      await this.command(['shell', 'am', 'start', '-W', '-n', clipboardActivity, '--es', 'clipboard', 'topic',
        '--es', 'topic', Buffer.from(query).toString('base64url')], signal)
      await delay(500, undefined, { signal })
      await this.guardChannelsSearch(signal)
      await this.command(['shell', 'input', 'keyevent', 'KEYCODE_PASTE'], signal)
    }
    let submitted = false
    for (let attempt = 0; attempt < 3; attempt++) {
      const prepared = await this.readChannelsSearch(signal)
      const controls = channelsSearchControls(prepared)
      if (controls.submit && controls.field && channelsQueryMatches(controls.field.text, query)) {
        await this.channelsSearchTap(channelsPoint(controls.submit, prepared), signal)
        submitted = true
        break
      }
    }
    if (!submitted) throw new KnowledgeError('channels-search-query-unverified', 'The keywords were not recognized in the Channels search field.')
    let previous: typeof this.channelsCandidates = []
    for (let attempt = 0; attempt < 8; attempt++) {
      await delay(500, undefined, { signal })
      const screen = await this.readChannelsSearch(signal)
      const visible = channelsSearchControls(screen)
      if (!visible.field || !channelsQueryMatches(visible.field.text, query) || !visible.tab) continue
      if (!visible.videos) {
        previous = []
        await this.channelsSearchTap(channelsPoint(visible.tab, screen), signal)
        continue
      }
      const candidates = channelsSearchResults(screen)
      const stable = refreshedChannelsCandidates(preceding, previous, candidates)
      previous = candidates
      if (stable.length > 0) return { screen, candidates: stable }
    }
  }

  private channelsResultsFor(query: string, screen: ChannelsSearchScreen): boolean {
    const controls = channelsSearchControls(screen)
    return !!controls.field && channelsQueryMatches(controls.field.text, query) && controls.videos
  }

  private async scrollChannelsResults(query: string, screen: ChannelsSearchScreen,
    direction: 'older' | 'earlier', signal: AbortSignal): Promise<ChannelsSearchScreen | undefined> {
    if (!this.channelsResultsFor(query, screen)) return undefined
    await this.guardChannelsSearch(signal)
    const x = Math.round(screen.width * .5)
    const top = Math.round(screen.height * .36)
    const bottom = Math.round(screen.height * .85)
    const [from, to] = direction === 'older' ? [bottom, top] : [top, bottom]
    await this.command(['shell', 'input', 'swipe', String(x), String(from), String(x), String(to), '540'], signal)
    for (let attempt = 0; attempt < 3; attempt++) {
      await delay(350, undefined, { signal })
      const visible = await this.readChannelsSearch(signal)
      if (this.channelsResultsFor(query, visible)) return visible
    }
  }

  private async searchScreen(signal: AbortSignal): Promise<Node[]> {
    if (this.openedSearchPlayer) {
      await this.foreground(signal)
      await this.command(['shell', 'input', 'keyevent', 'KEYCODE_BACK'], signal)
      this.openedSearchPlayer = false
      await delay(450, undefined, { signal })
    }
    return this.ownScreen(signal)
  }

  /** Open an exact result from the previous candidate list after verifying it is still visible.
   * @param index - one-based result number from the last successful search.
   * @param signal - cancellation before the next phone action.
   * @returns The selected result title after its player is verified.
   */
  async selectResult(index: number, signal: AbortSignal): Promise<string> {
    if (this.platform === 'wechat-channels') return this.selectChannelsResult(index, signal)
    const title = this.searchTitles[index - 1]
    if (!title) throw new KnowledgeError('douyin-results-unavailable', 'Search Douyin before choosing a candidate from its results.')
    const selected = videoResults(await this.searchScreen(signal)).filter(row => row.title === title)
    if (selected.length !== 1 || !selected[0]) {
      throw new KnowledgeError('douyin-results-unavailable', 'This search result changed. Search again and choose a visible candidate.')
    }
    await this.tap(selected[0].target, signal)
    this.openedSearchPlayer = true
    for (let load = 0; load < 8; load++) {
      await delay(300, undefined, { signal })
      try {
        await this.currentVideo(signal)
        return title
      } catch (error) {
        if (!(error instanceof KnowledgeError) || (error.code !== 'douyin-player-unverified'
          && error.code !== 'android-screen-unavailable')) throw error
      }
    }
    throw new KnowledgeError('douyin-player-unverified', 'Douyin opened the result, but the video player could not be verified.')
  }

  private async selectChannelsResult(index: number, signal: AbortSignal): Promise<string> {
    const candidate = this.channelsCandidates[index - 1]
    const query = this.channelsQuery
    if (!candidate || !query) throw new KnowledgeError('channels-results-unavailable', 'Search Channels and select a visible candidate.')
    await this.returnToChannelsSearch(signal)
    const current = await this.readChannelsSearch(signal)
    let selected = await this.findChannelsResult(query, candidate, current, 'earlier', signal)
    if (!selected) {
      const first = await this.loadChannelsResults(query, [], signal)
      if (first) selected = await this.findChannelsResult(query, candidate, first.screen, 'older', signal)
    }
    if (!selected) throw new KnowledgeError('channels-results-unavailable', 'Could not re-identify this candidate after refreshing. Choose another candidate or change keywords.')
    await this.channelsSearchTap(selected.target, signal)
    this.openedSearchPlayer = true
    await delay(850, undefined, { signal })
    const video = await this.settledChannelsCard(undefined, signal)
    const authorMatches = channelsLabelMatches(candidate.author ?? selected.author ?? '', video.author ?? '')
    const focused = await this.focusedActivity(signal)
    if (focused === channelsHome) throw new KnowledgeError('channels-result-unverified', 'The selected video player did not open.')
    if (!authorMatches) {
      const image = await this.screenshot(signal)
      const player = channelsSearchScreen.parse(await this.readChannels(image, signal, 'search'))
      if (await this.focusedActivity(signal) !== focused || !channelsPlayerCaptionMatches(player, candidate.title)) {
        throw new KnowledgeError('channels-result-unverified', 'The opened video did not match the selected result. Try another visible candidate.')
      }
    }
    return candidate.title
  }

  private async findChannelsResult(query: string, candidate: (typeof this.channelsCandidates)[number],
    first: ChannelsSearchScreen, direction: 'older' | 'earlier', signal: AbortSignal) {
    let page: ChannelsSearchScreen | undefined = first
    for (let position = 0; page && position <= channelsMaxResultSwipes; position++) {
      if (!this.channelsResultsFor(query, page)) break
      const matches = channelsSearchResults(page).filter(row => sameChannelsSearchCandidate(candidate, row))
      if (matches.length === 1) return matches[0]
      if (position < channelsMaxResultSwipes) page = await this.scrollChannelsResults(query, page, direction, signal)
    }
  }

  /** Search Douyin and open the first available result.
   * @param topic - search words supplied by the caller.
   * @param signal - cancellation before the next phone action.
   * @returns The selected result title.
   */
  async openTopic(topic: string, signal: AbortSignal): Promise<string> {
    await this.searchTopic(topic, signal)
    return this.selectResult(1, signal)
  }

  /**
   * Read a sufficiently distinct current-video title before assigning audio to a clip.
   * @param signal - cancellation before reading the player.
   * @param screenshot - optional guarded Channels screenshot to verify as evidence.
   * @returns Visible text indicating the current clip.
   */
  async currentVideo(signal: AbortSignal, screenshot?: Buffer): Promise<PhoneVideo> {
    if (this.platform === 'wechat-channels') {
      if (screenshot) return this.channelsVideo(screenshot, signal)
      for (let retry = 0; ; retry++) {
        try { return await this.channelsVideo(await this.screenshot(signal), signal) }
        catch (error) {
          if (!(error instanceof KnowledgeError) || error.code !== 'channels-video-unverified' || retry === 2) throw error
          await delay(250, undefined, { signal })
        }
      }
    }
    const nodes = await this.ownScreen(signal)
    const author = nodes.find(row => row.id.endsWith('/user_avatar') && row.label)?.label
      ?? nodes.find(row => /^@\S/.test(row.label))?.label
    const selected = nodes.find(row => /视频描述|作品描述/.test(row.label))?.label
    const description = selected ?? nodes.filter(row => row.label.length >= 12 && row.label !== author
      && !/(?:[，,]按钮|[，,]开关)$|^未选中|^已选中|^滑动|^进入|^背景音乐/.test(row.label)).map(row => row.label)
      .sort((a, b) => b.length - a.length)[0]
    if (!(description ?? author) || !nodes.some(shareButton)) {
      throw new KnowledgeError('douyin-player-unverified', 'Open a regular Douyin video with a visible description and share control.')
    }
    const title = (description ?? author ?? '').slice(0, 160)
    return { key: JSON.stringify([author, title]), title }
  }

  private async channelsVideo(screen: Buffer, signal: AbortSignal): Promise<ChannelsCard> {
    const result = channelsCardSchema.nullable().parse(await this.readChannels(screen, signal))
    if (result && Math.max(...result.toolbar) - Math.min(...result.toolbar) >= 35) return result
    throw new KnowledgeError('channels-video-unverified', 'Open a Channels video with a visible caption and try again.')
  }

  private async readChannels(screen: Buffer, signal: AbortSignal, mode?: 'search'): Promise<unknown> {
    const reader = this.config.channelsPlayerPath
    if (!reader) throw new KnowledgeError('channels-player-required', 'Configure the local Channels player reader before starting the study.')
    const directory = await mkdtemp(join(tmpdir(), 'dsh-channels-'))
    try {
      const path = join(directory, 'frame.png')
      await writeFile(path, screen, { signal })
      const { stdout } = await adb(reader, mode ? [path, mode] : [path], { encoding: 'utf8', timeout: 6000, maxBuffer: 64_000, signal })
      return JSON.parse(stdout)
    } catch (error) {
      signal.throwIfAborted()
      throw new KnowledgeError('channels-player-read-failed', 'The local reader could not inspect the current Channels video.', { cause: error })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }

  /**
   * Confirm a new card while recording is stopped, or confirm the initial open card.
   * @param previous - card recorded before the swipe, if any.
   * @param signal - cancellation of the study.
   * @returns The card observed stationary in two consecutive reads.
   */
  async settledChannelsCard(previous: PhoneVideo | undefined, signal: AbortSignal): Promise<PhoneVideo> {
    await this.requireChannelsCaptureProfile(signal)
    const timeout = AbortSignal.timeout(this.config.sampleSeconds * 4000)
    const scope = AbortSignal.any([signal, timeout])
    const check = new ChannelsCardCheck()
    try {
      while (!scope.aborted) {
        let card: ChannelsCard | undefined
        try {
          card = await this.channelsVideo(await this.screenshot(scope), scope)
        } catch (error) {
          if (!(error instanceof KnowledgeError) || error.code !== 'channels-video-unverified') throw error
        }
        const settled = check.observe(card, previous)
        if (settled) return settled
        await delay(300, undefined, { signal: scope })
      }
    } catch (error) {
      signal.throwIfAborted()
      if (!timeout.aborted) throw error
    }
    throw new KnowledgeError('channels-card-unsettled', 'The video description could not be matched across frames. Open the public video with its description visible.')
  }

  /** @param signal - cancellation before requesting the next video. */
  async nextVideo(signal: AbortSignal): Promise<void> {
    await this.foreground(signal)
    const screen = (await this.command(['shell', 'wm', 'size'], signal)).toString()
    const size = [...screen.matchAll(/(\d+)x(\d+)/g)].at(-1)
    if (!size) throw new KnowledgeError('android-screen-unavailable', 'Could not determine the phone display size.')
    const width = Number(size[1]), height = Number(size[2])
    const x = Math.floor(width * .46)
    await this.command(['shell', 'input', 'swipe', String(x), String(Math.floor(height * .72)),
      String(x), String(Math.floor(height * .3)), '270'], signal)
    await delay(450, undefined, { signal })
  }

  /**
   * Obtain the currently selected source through Douyin’s explicit copy-link control.
   * @param signal - cancellation before reading the copied public link.
   * @returns Verified Douyin reference or undefined when copying is unavailable.
   */
  async copySource(signal: AbortSignal): Promise<string | undefined> {
    let rows = await this.ownScreen(signal)
    const share = rows.find(shareButton)
    if (!share) return undefined
    await this.tap(share.center, signal)
    let copy: Node | undefined
    for (let attempt = 0; attempt < 5 && !copy; attempt++) {
      await delay(250, undefined, { signal })
      copy = (await this.ownScreen(signal)).find(copyButton)
    }
    if (!copy) {
      rows = await this.ownScreen(signal)
      if (rows.some(row => row.label === '分享给')) await this.closeShareSheet(signal)
      return undefined
    }
    await this.audio('prepare-link', signal)
    await this.tap(copy.center, signal)
    await delay(650, undefined, { signal })
    if (copy.label === '分享链接') {
      for (let attempt = 0; attempt < 5; attempt++) {
        rows = await this.ownScreen(signal)
        if (rows.some(row => row.label.startsWith('链接已复制成功'))) break
        await delay(250, undefined, { signal })
      }
      if (rows.some(row => row.label.startsWith('链接已复制成功') || row.label === '分享给')) {
        await this.closeShareSheet(signal)
      }
    }
    await this.command(['shell', 'am', 'start', '-W', '-n', clipboardActivity, '--es', 'clipboard', 'read'], signal)
    await delay(550, undefined, { signal })
    await this.foreground(signal)
    return douyinCitationUrl((await this.audio('link', signal)).toString('utf8'))
  }

  private async closeShareSheet(signal: AbortSignal): Promise<void> {
    await this.foreground(signal)
    await this.command(['shell', 'input', 'keyevent', 'KEYCODE_BACK'], signal)
  }

  /**
   * Capture the current authorized foreground player.
   * @param signal - cancellation of the PNG read.
   * @returns A PNG of the selected player.
   */
  async screenshot(signal: AbortSignal): Promise<Buffer> {
    await this.foreground(signal)
    const data = await this.command(['exec-out', 'screencap', '-p'], signal, 5_000_000)
    if (this.platform === 'wechat-channels') await this.foreground(signal)
    if (data.length < 100 || data.readUInt32BE(0) !== 0x89504e47) {
      throw new KnowledgeError('android-frame-unavailable', 'The phone did not expose a usable screenshot of the player.')
    }
    return data
  }
}
