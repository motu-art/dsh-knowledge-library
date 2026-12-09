/** Resolve share links and assign stable local identifiers to playback sources. */
import { createHash } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { KnowledgeError } from './store.ts'
import { videoLink } from './video-links.ts'
import type { VideoLink } from './video-links.ts'

/** Stable recording identity used to deduplicate within a workspace. */
export type PlaybackId = Branded<'KnowledgePlaybackId'>

/** Resolved playback destination with a stable identity. */
export type PlaybackSource = VideoLink & { id: PlaybackId }

/**
 * Resolve a supported link before queue admission.
 * @param value - submitted source link.
 * @param signal - cancellation before the task is saved.
 * @returns The canonical source, including the chosen Bilibili part.
 */
export async function resolveVideoSource(value: string, signal: AbortSignal): Promise<PlaybackSource> {
  const parsed = videoLink(value.trim())
  if (!parsed) throw new KnowledgeError('unsupported-video', 'Use a public HTTPS YouTube, Bilibili, MP4, or video-page link.')
  if (parsed.kind !== 'bilibili-share') return identifyVideo(parsed)
  try {
    const response = await fetch(parsed.url, { redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) })
    const destination = response.headers.get('location')
    await response.body?.cancel()
    if (response.status >= 300 && response.status < 400 && destination) {
      const target = videoLink(new URL(destination, parsed.url).href)
      if (target?.kind === 'bilibili') return identifyVideo(target)
    }
  } catch (error) {
    signal.throwIfAborted()
    throw new KnowledgeError('video-share-unavailable', 'Open the Bilibili share link and paste its video-page address.', { cause: error })
  }
  throw new KnowledgeError('video-share-unavailable', 'Open the Bilibili share link and paste its video-page address.')
}

/**
 * Assign an identity to a canonical playback source.
 * @param link - resolved video link.
 * @returns Identity compatible with saved YouTube tasks.
 */
export function identifyVideo(link: VideoLink): PlaybackSource {
  let id: string
  switch (link.kind) {
    case 'youtube': id = link.youtubeId; break
    case 'bilibili': id = `bilibili:${link.bvid}:${link.part}`; break
    default: id = `web:${createHash('sha256').update(link.url).digest('hex')}`
  }
  return { ...link, id: brandString<PlaybackId>(id) }
}
