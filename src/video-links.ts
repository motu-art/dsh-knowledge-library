/** Canonical playback locations and timestamp links shared by the Host and Client. */

/** Video locations accepted by the learning queue before resolving a share link. */
export type VideoLink =
  | { kind: 'youtube'; url: string; youtubeId: string }
  | { kind: 'bilibili'; url: string; bvid: string; part: number }
  | { kind: 'bilibili-share' | 'web' | 'mp4'; url: string }

/**
 * Parse a public HTTPS address for anonymous browser playback.
 * @param value - link supplied by the user or read from a video page.
 * @returns The URL when it has an ordinary public hostname and default port.
 */
export function publicPlaybackUrl(value: string): URL | undefined {
  if (value.length > 4096) return undefined
  let url: URL
  try {
    url = new URL(value)
  } catch (_invalidUrl) {
    return undefined
  }
  const host = url.hostname.replace(/\.$/, '')
  if (url.protocol !== 'https:' || url.username || url.password || url.port
    || !host.includes('.') || !/[a-z]$/.test(host) || /\.(?:localhost|local|internal|lan|home|test|onion)$/.test(host)) return undefined
  return url
}

/**
 * Normalize a link explicitly copied from the Douyin phone player.
 * @param value - candidate from the mobile capture session.
 * @returns A citeable watch or short link when the address identifies one video.
 */
export function douyinCitationUrl(value: string): string | undefined {
  const url = publicPlaybackUrl(value)
  if (!url) return undefined
  if (url.hostname === 'v.douyin.com' && /^\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname)) return `${url.origin}${url.pathname.replace(/\/$/, '')}/`
  if (url.hostname === 'www.douyin.com' && /^\/video\/[0-9]+\/?$/.test(url.pathname)) return `${url.origin}${url.pathname.replace(/\/$/, '')}`
  return undefined
}

/**
 * Normalize a public WeChat Channels share or official preview URL to the original share address.
 * @param value - candidate for one public video.
 * @returns The short link when it identifies a specific Channels video.
 */
export function channelsCitationUrl(value: string): string | undefined {
  const url = publicPlaybackUrl(value)
  if (!url) return undefined
  let id: string | null | undefined
  if (url.hostname === 'weixin.qq.com') id = /^\/sph\/([A-Za-z0-9_-]+)\/?$/.exec(url.pathname)?.[1]
  if (url.hostname === 'channels.weixin.qq.com' && url.pathname === '/finder-preview/pages/sph') {
    const ids = url.searchParams.getAll('id')
    if (ids.length === 1) id = ids[0]
  }
  if (id && /^[A-Za-z0-9_-]{1,128}$/.test(id)) return `https://weixin.qq.com/sph/${id}`
  return undefined
}

/**
 * Resolve a link associated with a phone recording.
 * @param value - stored or supplied share link.
 * @returns The normalized link for a supported mobile video.
 */
export function mobileCitationUrl(value: string): string | undefined {
  return douyinCitationUrl(value) ?? channelsCitationUrl(value)
}

/**
 * Build the canonical watch address used for legacy YouTube identifiers.
 * @param id - previously stored YouTube ID.
 * @returns Stable YouTube watch address.
 */
export function youtubeWatchUrl(id: string): string {
  return `https://www.youtube.com/watch?v=${id}`
}

/**
 * Normalize a YouTube, Bilibili, MP4, or ordinary video-page link.
 * @param value - public link from the queue or from stored evidence.
 * @returns The accepted playback location and any platform identity.
 */
export function videoLink(value: string): VideoLink | undefined {
  const url = publicPlaybackUrl(value)
  if (!url) return undefined
  const host = url.hostname
  if (host === 'youtu.be' || ['www.youtube.com', 'youtube.com', 'm.youtube.com'].includes(host)) {
    let id: string | undefined
    if (host === 'youtu.be') id = url.pathname.slice(1)
    else if (url.pathname === '/watch') id = url.searchParams.get('v') ?? undefined
    else id = /^\/(?:shorts|live)\/([^/]+)$/.exec(url.pathname)?.[1]
    return id && /^[\w-]{11}$/.test(id) ? { kind: 'youtube', youtubeId: id, url: youtubeWatchUrl(id) } : undefined
  }
  if (host === 'b23.tv') {
    if (!/^\/[a-zA-Z0-9]+\/?$/.test(url.pathname)) return undefined
    return { kind: 'bilibili-share', url: url.origin + url.pathname }
  }
  if (host === 'bilibili.com' || host.endsWith('.bilibili.com')) {
    const embedded = host === 'player.bilibili.com' && url.pathname === '/player.html'
    const bvid = embedded ? url.searchParams.get('bvid') : /^\/video\/(BV[a-zA-Z0-9]{10})\/?$/.exec(url.pathname)?.[1]
    const partValue = url.searchParams.get('p') ?? '1'
    const part = Number(partValue)
    if (!bvid || !/^BV[a-zA-Z0-9]{10}$/.test(bvid) || !/^[1-9]\d*$/.test(partValue) || !Number.isSafeInteger(part)
      || url.searchParams.has('cid') || url.searchParams.has('episodeId')) return undefined
    return { kind: 'bilibili', bvid, part, url: `https://www.bilibili.com/video/${bvid}/?p=${part}` }
  }
  if (host === 'douyin.com' || host.endsWith('.douyin.com')) return undefined
  if (/\.mp4$/i.test(url.pathname)) {
    url.hash = ''
    return { kind: 'mp4', url: url.href }
  }
  return { kind: 'web', url: url.href }
}

/**
 * Build the richest time link supported by a playback location.
 * @param source - original source URL stored with the evidence.
 * @param seconds - position on the original video timeline.
 * @returns The destination and whether it requests a seek.
 */
export function videoCitation(source: string, seconds: number): { href: string; seeks: boolean; capture?: true } {
  const mobile = mobileCitationUrl(source)
  if (mobile) return { href: mobile, seeks: false, capture: true }
  const link = videoLink(source)
  if (!link) return { href: source, seeks: false }
  const url = new URL(link.url)
  switch (link.kind) {
    case 'youtube': url.searchParams.set('t', `${Math.floor(seconds)}s`); break
    case 'bilibili': url.searchParams.set('t', String(Math.floor(seconds))); break
    case 'mp4': url.hash = `t=${Math.floor(seconds)}`; break
    default: return { href: url.href, seeks: false }
  }
  return { href: url.href, seeks: true }
}
