/** Extracts and validates timestamped evidence from public YouTube transcript pages. */

import TurndownService from 'turndown'

/** A publisher transcript block anchored to a time in its source video. */
export interface TranscriptSegment {
  readonly seconds: number
  readonly text: string
}

/**
 * Parse the ID of a supported YouTube video URL, including a watch deep link.
 * @param url - public video URL supplied by the user or quoted in a transcript.
 * @returns The video ID, or undefined for unsupported URLs.
 */
export function videoId(url: string): string | undefined {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    // Invalid user input has no video identity.
    return undefined
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return undefined
  const host = parsed.hostname
  const id = host === 'youtu.be' ? parsed.pathname.slice(1)
    : ['www.youtube.com', 'youtube.com', 'm.youtube.com'].includes(host)
      ? parsed.pathname === '/watch' ? parsed.searchParams.get('v') : /^\/(?:shorts|live)\/([^/]+)$/.exec(parsed.pathname)?.[1]
      : undefined
  return id && /^[\w-]{11}$/.test(id) ? id : undefined
}

/**
 * Collapse whitespace to compare an excerpt with the stored publisher text.
 * @param text - transcript text or an evidence excerpt.
 * @returns A normalized string for exact substring comparison.
 */
export function normalizeQuote(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim()
}

/**
 * Read only the transcript section and accept time links that identify the exact video.
 * @param markdown - publisher text with a Transcript heading and linked timestamps.
 * @param id - exact YouTube video ID selected for import.
 * @returns Non-empty time blocks ordered by their position in the video.
 */
export function parseTranscript(markdown: string, id: string): TranscriptSegment[] {
  const transcriptHeading = /^#{1,6}[^\S\r\n]+(?:(?:video|full) )?(?:transcript|字幕|逐字稿)\s*$/im.exec(markdown)
  if (!transcriptHeading) return []
  const section = markdown.slice(transcriptHeading.index + transcriptHeading[0].length)
    .split(/^#{1,6}\s+(?:related|about|subscribe|comments|更多|评论)\b/im, 1)[0] ?? ''
  const anchors = [...section.matchAll(/\[((?:\d+:)?\d{1,2}:\d{2})\]\((https:\/\/[^\s)]+)\)/g)]
  const segments = new Map<number, string>()
  for (const [index, anchor] of anchors.entries()) {
    const [, timestamp, href] = anchor
    if (timestamp === undefined || href === undefined || videoId(href) !== id) continue
    const seconds = timestamp.split(':').reduce((total, piece) => total * 60 + Number(piece), 0)
    const target = new URL(href)
    if (Number(/^(\d+)s?$/.exec(target.searchParams.get('t') ?? '')?.[1]) !== seconds) continue
    const lineStart = section.lastIndexOf('\n', anchor.index - 1) + 1
    if (/^#{1,6}\s/.test(section.slice(lineStart, anchor.index))) continue
    const start = anchor.index + anchor[0].length
    const nextHeading = /^#{1,6}\s/m
    const text = normalizeQuote(section.slice(start, anchors[index + 1]?.index)
      .split(nextHeading, 1)[0] ?? '')
    if (text) segments.set(seconds, normalizeQuote([segments.get(seconds), text].filter(Boolean).join(' ')))
  }
  return Array.from(segments, ([seconds, text]) => ({ seconds, text })).sort((left, right) => left.seconds - right.seconds)
}

/**
 * Convert a bounded HTML document into publisher text.
 * @param html - decoded HTML supplied by the web fetch provider.
 * @returns Markdown with source links preserved.
 */
export function transcriptMarkdown(html: string): string {
  const converter = new TurndownService({ headingStyle: 'atx' })
  converter.remove(['script', 'style', 'noscript', 'nav', 'footer'])
  return converter.turndown(html)
}
