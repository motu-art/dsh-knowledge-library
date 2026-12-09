/** Route fixture watch pages to local media through a real isolated Chromium. */
import { registerHooks } from 'node:module'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export const biliVideo = 'https://www.bilibili.com/video/BV1VQbYeEE4Q/'
export const webVideo = 'https://learning.example.com/screen-demo'
export const mp4Video = 'https://media.example.com/demo.mp4'
export const multipleVideos = 'https://learning.example.com/multiple'
export const atPlaybackLimitUrl = 'https://www.youtube.com/watch?v=ddddddddddd'
export const overPlaybackLimitUrl = 'https://www.youtube.com/watch?v=eeeeeeeeeee'
import { chromium as browser } from 'playwright-core'

const videos = new Map()
const opens = new Map()
let active = 0
let highWater = 0
export const counts = () => ({ active, highWater, opens: Object.fromEntries(opens) })

export const chromium = {
  async launch(options) {
    const instance = await browser.launch(options)
    active++
    highWater = Math.max(highWater, active)
    return {
      async newPage(pageOptions) {
        const page = await instance.newPage(pageOptions)
        await page.route('https://www.youtube.com/watch?v=*', async (route) => {
          const url = route.request().url()
          const id = new URL(url).searchParams.get('v')
          const duration = url === atPlaybackLimitUrl ? 1800 : url === overPlaybackLimitUrl ? 1801 : undefined
          if (duration === undefined && !['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc'].includes(id)) return route.abort()
          opens.set(id, (opens.get(id) ?? 0) + 1)
          const mediaId = duration === undefined ? id : 'aaaaaaaaaaa'
          if (!videos.has(mediaId)) videos.set(mediaId, await readFile(join(process.env.DSH_KNOWLEDGE_TEST_MEDIA, `${mediaId}.webm`)))
          const encoded = videos.get(mediaId).toString('base64')
          const metadata = duration === undefined ? '' : `<script>Object.defineProperty(document.querySelector("video"), "duration", {value: ${duration}})</script>`
          const reset = id === 'aaaaaaaaaaa' && opens.get(id) === 1
            ? '<script>document.querySelector("video").addEventListener("timeupdate", event => { if (event.target.currentTime > 1) event.target.remove() })</script>'
            : ''
          await route.fulfill({ contentType: 'text/html',
            body: `<!doctype html><title>Learning fixture ${id[0].toUpperCase()}</title><video class="html5-main-video" preload="auto" muted autoplay src="data:video/webm;base64,${encoded}"></video>${reset}${metadata}` })
        })
        await page.route(`${biliVideo}?p=*`, async route => {
          const part = Number(new URL(route.request().url()).searchParams.get('p'))
          const bvid = 'BV1VQbYeEE4Q'
          const pages = [{ page: 1, cid: 11 }, { page: 2, cid: 12 }]
          const state = { p: part, cid: pages[part - 1]?.cid ?? 11, videoData: { bvid, pages } }
          const media = await readFile(join(process.env.DSH_KNOWLEDGE_TEST_MEDIA, part === 2 ? 'bbbbbbbbbbb.webm' : 'aaaaaaaaaaa.webm'))
          const rounded = part === 1 ? `<script>
            const video = document.querySelector('video');
            const duration = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'duration').get;
            Object.defineProperty(video, 'duration', { get: () => duration.call(video) + (video.currentTime < 2 ? 0.6 : 0) });
            video.addEventListener('ended', () => video.remove());
          </script>` : ''
          await route.fulfill({ contentType: 'text/html', body:
            `<!doctype html><title>Bilibili · Part ${part}</title><script>window.__INITIAL_STATE__=${JSON.stringify(state)}</script><div class="bpx-player-container"><video preload="auto" src="data:video/webm;base64,${media.toString('base64')}"></video></div>${rounded}` })
        })
        await page.route(webVideo, route => route.fulfill({ contentType: 'text/html', body:
          '<!doctype html><title>Screen demonstration</title><iframe src="https://media.example.com/player"></iframe>' }))
        await page.route('https://media.example.com/player', route => route.fulfill({ contentType: 'text/html', body:
          `<!doctype html><video preload="auto" src="${mp4Video}"></video>` }))
        await page.route(multipleVideos, route => route.fulfill({ contentType: 'text/html', body:
          '<!doctype html><video controls></video><video controls></video>' }))
        await page.route(mp4Video, async route => {
          const body = await readFile(process.env.DSH_KNOWLEDGE_TEST_MP4)
          await route.fulfill({ contentType: 'video/mp4', body })
        })
        return page
      },
      async close() {
        await instance.close()
        active--
      },
    }
  },
}

registerHooks({
  resolve(name, context, next) {
    if (name === 'playwright-core' && context.parentURL?.endsWith('/knowledge-library/lib/index.js')) {
      return { url: import.meta.url, shortCircuit: true }
    }
    return next(name, context)
  },
})
