/** Read search controls and visible public video cards from the local Channels OCR reader. */
import { z } from 'zod'

/** Screenshot dimensions and locally recognized text in normalized screen coordinates. */
export const channelsSearchScreen = z.object({
  width: z.number().int().positive(), height: z.number().int().positive(),
  videoTabActive: z.boolean().optional(),
  rows: z.array(z.object({ text: z.string().max(160), left: z.number(), top: z.number(),
    width: z.number(), height: z.number() })).max(120),
})
/** Text boxes from one recognized phone screenshot. */
export type ChannelsSearchScreen = z.infer<typeof channelsSearchScreen>
type Row = ChannelsSearchScreen['rows'][number]

/** @param text - screen text or submitted keywords.
 * @returns A comparison value independent of whitespace, punctuation and letter case.
 */
export function channelsText(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

function ocrText(text: string): string {
  return channelsText(text).replace(/[il1]/g, 'i').replace(/[o0]/g, 'o')
}

/** @param displayed - keywords recognized in the search field.
 * @param submitted - text entered by this study.
 * @returns Whether all keywords match after normalizing common Latin OCR confusions.
 */
export function channelsQueryMatches(displayed: string, submitted: string): boolean {
  const expected = ocrText(submitted)
  return !!expected && ocrText(displayed) === expected
}

/** @param earlier - title shown to the agent.
 * @param current - title recognized on a later frame of the results page.
 * @returns Whether both labels identify the same visible opening, even if OCR drops a wrapped line.
 */
export function channelsResultTitleMatches(earlier: string, current: string): boolean {
  const first = ocrText(earlier)
  const second = ocrText(current)
  if (first === second) return !!first
  const overlap = Math.min(first.length, second.length)
  return overlap >= 8 && overlap / Math.max(first.length, second.length) >= .5
    && first.slice(0, overlap) === second.slice(0, overlap)
}

/** @param left - previously recognized label.
 * @param right - label read again from the current screen.
 * @returns Whether the labels match, allowing one missing trailing character on longer labels.
 */
export function channelsLabelMatches(left: string, right: string): boolean {
  const first = channelsText(left)
  const second = channelsText(right)
  const shorter = first.length <= second.length ? first : second
  const longer = first.length > second.length ? first : second
  return !!shorter && (shorter === longer
    || (shorter.length >= 4 && longer.length === shorter.length + 1 && longer.startsWith(shorter)))
}

/** @param row - OCR box of a verified control.
 * @param screen - screenshot owning the box.
 * @returns Physical screen coordinates for the box center.
 */
export function channelsPoint(row: Row, screen: ChannelsSearchScreen): readonly [number, number] {
  return [Math.round((row.left + row.width / 2) * screen.width), Math.round((row.top + row.height / 2) * screen.height)]
}

/** @param screen - foreground Channels home, verified by the caller.
 * @returns Search icon position only for the recognized home navigation bar.
 */
export function channelsHomeSearch(screen: ChannelsSearchScreen): readonly [number, number] | undefined {
  const header = screen.rows.filter(row => row.top > 0.04 && row.top < 0.107)
  const recommended = header.find(row => channelsText(row.text) === '推荐' && row.left > 0.55 && row.left < 0.73)
  if (!recommended || !header.some(row => channelsText(row.text).startsWith('朋友'))
    || !header.some(row => channelsText(row.text) === '关注')) return undefined
  return [Math.round(screen.width * .81), channelsPoint(recommended, screen)[1]]
}

/** @param screen - foreground Channels search page.
 * @returns Recognized submission control, current field contents and video tab when present.
 */
export function channelsSearchControls(screen: ChannelsSearchScreen) {
  const submit = screen.rows.find(row => row.left > 0.63 && row.top > 0.045 && row.top < 0.116 && channelsText(row.text) === '搜索')
  const header = screen.rows.filter(row => row.top > 0.05 && row.top < 0.115)
  const field = header.find(row => row.left > 0.09 && row.left < 0.25)
    ?? header.find(row => row.left > 0.015 && row.left < 0.07 && /^[<＜‹❮]\s*\S/.test(row.text))
  const tabs = screen.rows.filter(row => row.top > 0.125 && row.top < 0.205)
  const tab = tabs.some(row => channelsText(row.text) === '全部') && tabs.some(row => channelsText(row.text) === '账号')
    ? tabs.find(row => channelsText(row.text) === '视频') : undefined
  const filters = screen.rows.filter(row => row.top > 0.2 && row.top < 0.27)
  const hasDuration = filters.some(row => channelsText(row.text).startsWith('时长'))
  const hasVideoOrder = ['不限', '最新', '最热'].every(label => filters.some(row => channelsText(row.text) === label))
  const videos = !!tab && (screen.videoTabActive === true || hasDuration || hasVideoOrder)
  return { submit, field, tab, videos }
}

const relativeDate = /^\d+\s*(?:秒钟?|分钟?|小时|天|个?月|年)前$/

function titleRow(row: Row, column: number): boolean {
  return row.left - column < 0.096 && channelsText(row.text).length >= 4
    && !/^(?:转发|点赞|评论|分享)\s*\d|^\d.*(?:前|浏览|播放)$/.test(row.text)
}

/** @param screen - foreground search screen with the Videos filter selected.
 * @returns Up to five recognizable video candidates in screen reading order.
 */
export function channelsSearchResults(screen: ChannelsSearchScreen) {
  if (!channelsSearchControls(screen).videos) return []
  const rows = [...screen.rows].sort((a, b) => a.top - b.top || a.left - b.left)
  const results: { title: string; author?: string; target: readonly [number, number] }[] = []
  for (const time of rows) {
    const column = time.left < 0.5 ? 0 : 0.5
    if (time.top < 0.29 || time.left - column > 0.13 || !/^\d{1,2}:\d{2}(?::\d{2})?(?:\s|$)/.test(time.text)) continue
    const card = rows.filter(row => (row.left < 0.5 ? 0 : 0.5) === column)
    if (card.some(row => row.top > time.top - 0.25 && row.top < time.top && channelsText(row.text) === '广告')) continue
    const caption = card.filter(row => row.top > time.top + time.height && row.top < time.top + 0.104 && titleRow(row, column))
    const title = caption.slice(0, 2).map(row => row.text.trim()).join(' ')
    if (!title || results.some(result => channelsText(result.title) === channelsText(title))) continue
    const author = card.find(row => row.top > (caption.at(-1)?.top ?? time.top) && row.top < time.top + .185
      && row.left - column > .096 && row.left - column < .23 && channelsText(row.text).length > 2)?.text
      .replace(/\s*\d+\s*(?:秒钟?|分钟?|小时|天|个?月|年)前$/, '').trim()
    const target = [Math.round((column + 0.25) * screen.width), Math.round((time.top - 0.04) * screen.height)] as const
    results.push({ title, ...(author && { author }), target })
    if (results.length === 5) break
  }
  for (const posted of rows) {
    if (results.length === 5) break
    if (posted.top < .45 || !relativeDate.test(posted.text.trim())) continue
    const column = posted.left < .5 ? 0 : .5
    const card = rows.filter(row => (row.left < .5 ? 0 : .5) === column)
    const author = card.find(row => row.top >= posted.top - .05 && row.top < posted.top + .013
      && row.left - column > .096 && row.left - column < .23 && !relativeDate.test(row.text.trim())
      && /\p{L}/u.test(row.text))
    if (!author) continue
    const target = [Math.round((column + .25) * screen.width), Math.round((author.top - .15) * screen.height)] as const
    if (results.some(result => result.target[0] === target[0] && Math.abs(result.target[1] - target[1]) < .045 * screen.height)) continue
    if (card.some(row => row.top > author.top - .4 && row.top < author.top && channelsText(row.text) === '广告')) continue
    const caption = card.filter(row => row.top > author.top - .095 && row.top < author.top - .02 && titleRow(row, column))
    const title = caption.slice(0, 2).map(row => row.text.trim()).join(' ')
    const authorText = channelsText(author.text).length > 1 ? author.text.trim() : undefined
    if (!title || (!authorText && caption.length < 2) || results.some(result => channelsResultTitleMatches(result.title, title))) continue
    results.push({ title, ...(authorText && { author: authorText }), target })
  }
  return results.sort((left, right) => Math.abs(left.target[1] - right.target[1]) < .035 * screen.height
    ? left.target[0] - right.target[0] : left.target[1] - right.target[1])
}

type Candidate = ReturnType<typeof channelsSearchResults>[number]

/** @param left - one recognized public search card.
 * @param right - card from another frame or scroll position.
 * @returns Whether both are identifiable as the same title without conflicting authors.
 */
export function sameChannelsSearchCandidate(left: Candidate, right: Candidate): boolean {
  return channelsResultTitleMatches(left.title, right.title)
    && (!left.author || !right.author || channelsLabelMatches(left.author, right.author))
}

function sameWrappedTitle(left: Candidate, right: Candidate): boolean {
  if (left.author && right.author && !channelsLabelMatches(left.author, right.author)) return false
  const [shorter, longer] = left.title.length <= right.title.length ? [left.title, right.title] : [right.title, left.title]
  const fragment = ocrText(shorter)
  return fragment.length >= 6 && shorter.includes('#') && longer.includes('#') && ocrText(longer).endsWith(fragment)
}

/** @param existing - cards retained in scroll order.
 * @param visible - cards recognized at the current scroll position.
 * @returns Retained cards followed by distinct candidates from this screen.
 */
export function mergeChannelsCandidates(existing: Candidate[], visible: Candidate[]): Candidate[] {
  const result = [...existing]
  for (const row of visible) {
    const index = result.findIndex(old => sameChannelsSearchCandidate(old, row) || sameWrappedTitle(old, row))
    const matched = result[index]
    if (!matched) result.push(row)
    else if (ocrText(row.title).length > ocrText(matched.title).length) result[index] = row
  }
  return result
}

/** @param preceding - cards visible before the query changed.
 * @param previous - cards read from the last screenshot of the new query.
 * @param current - cards read from the current screenshot of the new query.
 * @returns Stable cards only after a new card distinguishes this response from the previous query.
 */
export function refreshedChannelsCandidates(preceding: Candidate[], previous: Candidate[], current: Candidate[]): Candidate[] {
  const stable = current.filter(row => previous.some(old => channelsResultTitleMatches(old.title, row.title)))
  return stable.some(row => !preceding.some(old => channelsResultTitleMatches(old.title, row.title))) ? stable : []
}

/** @param screen - screenshot of a verified, open Channels player.
 * @param title - visible title of the selected search result.
 * @returns Whether the opening of that title appears in the player's caption.
 */
export function channelsPlayerCaptionMatches(screen: ChannelsSearchScreen, title: string): boolean {
  const expected = ocrText(title).slice(0, 8)
  if (expected.length < 6) return false
  const caption = screen.rows.filter(row => row.top >= .78 && row.top < .91 && row.left < .72)
    .sort((a, b) => Math.abs(a.top - b.top) < .009 ? a.left - b.left : a.top - b.top)
    .map(row => row.text).join(' ')
  return ocrText(caption).includes(expected)
}
