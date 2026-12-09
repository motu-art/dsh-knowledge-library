/** Walk the shared queue through native Agent tools and owner-scoped Remote methods. */
import assert from 'node:assert/strict'
import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { LlmAdapter } from '@deepseek-ai/dsh-llm'
import { createTranscriber } from '../../../speech-to-text-sensevoice/lib/types/inference.js'
import { Config } from '../../../speech-to-text-sensevoice/lib/types/config.js'
import { atPlaybackLimitUrl, biliVideo, counts, mp4Video, multipleVideos, overPlaybackLimitUrl, webVideo } from './learning-browser.mjs'
import { AndroidDevice, ChannelsCardCheck, samePhoneVideo, sameSettledChannelsCard } from '../../lib/types/android-device.js'
import { channelsLabelMatches, channelsPlayerCaptionMatches, channelsQueryMatches, channelsResultTitleMatches, channelsSearchControls, channelsSearchResults, mergeChannelsCandidates, refreshedChannelsCandidates } from '../../lib/types/channels-search.js'
import { verifyEvidence } from '../../lib/types/store.js'
import { mobileTranscript } from '../../lib/types/mobile-transcript.js'
import { videoCitation } from '../../lib/types/video-links.js'

export const name = 'knowledge-learning-smoke'
export const inject = ['agents', 'llm', 'workspaceRegistry', 'appReady', 'appExit', 'knowledgeLibrary', 'speechToText']
const urls = ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc'].map(id => `https://www.youtube.com/watch?v=${id}`)

function stop(text) {
  return [
    { type: 'block-start', index: 0, blockType: 'text' }, { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } }, { type: 'finish', reason: { kind: 'stop' } },
  ]
}
function call(name, args) {
  const id = crypto.randomUUID()
  const json = JSON.stringify(args)
  return [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: json },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: json } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
}

class Organizer extends LlmAdapter {
  interruptedOrganization = false

  constructor(multi) { super(); this.multi = multi }

  providerInfo(provider) { return { id: provider, name: 'Fixture organizer' } }
  async listModels(provider) { return [this.resolveModel(provider, 'organizer')] }
  resolveModel(provider, id) {
    return { provider, id, name: 'Fixture organizer', inputModalities: this.multi ? ['text', 'image'] : ['text'] }
  }
  async *stream({ messages, tools, signal }) {
    signal?.throwIfAborted()
    if (tools?.some(tool => tool.name === 'knowledge_review_evidence')) {
      if (messages.some(message => message.role === 'tool')) {
        yield* stop('Evidence reviewed.')
        return
      }
      const request = messages.flatMap(message => message.content).find(block =>
        block.type === 'text' && block.text.startsWith('Review the cited material'))
      const candidates = JSON.parse(request.text.slice(request.text.indexOf('\n') + 1))
      for (const row of candidates) {
        if (row.title === 'Recovered measurement case' && row.quote === 'Use the product name in the answer audit.') {
          assert.deepEqual(row.additionalEvidence, [{ seconds: 0, quote: 'the answer audit.' }])
        }
      }
      yield* call('knowledge_review_evidence', { verdicts: candidates.map(row => ({
        candidate: row.candidate, supported: row.title !== 'Unsupported statistic', wrongClaim: false,
        reason: row.title === 'Unsupported statistic' ? 'The source does not report this number.' : 'The source states the claim.',
      })) })
      return
    }
    if (!tools?.some(tool => tool.name === 'knowledge_submit_learning')) {
      yield* stop('Learning fixture')
      return
    }
    const outputs = messages.filter(message => message.role === 'tool')
    const reconsideration = messages.flatMap(message => message.content).find(block =>
      block.type === 'text' && block.text.startsWith('Rejected candidates and nearby transcript blocks:'))
    const expectedTools = ['knowledge_submit_learning']
    if (!reconsideration) expectedTools.unshift('knowledge_read_transcript')
    if (tools.some(tool => tool.name === 'knowledge_find')) expectedTools.unshift('knowledge_find')
    assert.deepEqual(tools.map(tool => tool.name).sort(), expectedTools)
    if (reconsideration) {
      const { candidates, excerpts } = JSON.parse(reconsideration.text.split('\n')[1])
      assert(excerpts.some(block => block.seconds === candidates[0].seconds && block.text.includes(candidates[0].quote)))
      assert(candidates.every(candidate => candidate.title === 'Unsupported statistic' && candidate.reason === 'The source does not report this number.'))
      if (outputs.length === 0) {
        const candidate = candidates[0]
        const record = {
          action: 'new_case', replaces: candidate.number, title: 'Recovered measurement case', topic: 'Learning fixture',
          claim: 'Measurement case: ' + candidate.quote, start_seconds: candidate.seconds, quote: candidate.quote,
          ...(candidate.quote === 'Use the product name in the answer audit.' && {
            additional_evidence: [{ start_seconds: candidate.seconds, quote: 'the answer audit.' }],
          }),
        }
        const claims = /^Retained preview/.test(candidate.quote) ? [] : [record]
        yield* call('knowledge_submit_learning', { claims })
        return
      }
      yield* stop('Reconsideration submitted.')
      return
    }
    if (outputs.length === 0) {
      yield* call('knowledge_read_transcript', {})
      return
    }
    if (outputs.length === 1) {
      const output = outputs[0].content.find(block => block.type === 'text')
      const text = JSON.parse(output.text)
      const excerpt = text.excerpts.find(row => row.text.length >= 12)
      if (!excerpt) throw Error('Real speech recognition did not return an excerpt')
      if (!this.multi && /verify/i.test(excerpt.text) && !this.interruptedOrganization) {
        this.interruptedOrganization = true
        yield* stop('Fixture did not submit a result on the first attempt.')
        return
      }
      const frame = messages.flatMap(message => message.content).find(block =>
        block.type === 'text' && /^Screen keyframe at [0-9]+s$/.test(block.text))
      const frameSeconds = frame && Number(frame.text.match(/[0-9]+/)?.[0])
      const primary = {
        title: `Fixture knowledge ${excerpt.text.split(' ').slice(0, 3).join(' ')}`,
        topic: 'Learning fixture', claim: excerpt.text, relation: 'supports',
        start_seconds: excerpt.seconds, quote: excerpt.text.slice(0, 150).trim(),
        ...(frameSeconds === undefined ? {} : { frame_seconds: frameSeconds }),
      }
      const supported = excerpt.text.startsWith('Retained preview') ? [] : [primary]
      yield* call('knowledge_submit_learning', { claims: [...supported, {
        ...primary, title: 'Unsupported statistic', claim: 'Exactly 99 percent of all websites cite this source.',
      }] })
      return
    }
    yield* stop('The learning results are staged.')
  }
}

export function apply(ctx, config) {
  const dataRoot = process.env.DSH_KNOWLEDGE_TEST_MODELS
  const recognize = createTranscriber({ ...Config({ dataRoot }), model: join(dataRoot, 'model.int8.onnx'),
    tokens: join(dataRoot, 'tokens.txt'), vad: join(dataRoot, 'silero_vad.onnx') })
  ctx.effect(() => ctx.speechToText.register({
    info: { id: 'learning-test-asr', name: 'Local SenseVoice', location: 'host-local', languages: ['auto', 'en'] },
    async transcribe({ audio }, signal) { signal.throwIfAborted(); return recognize(audio, 'en') },
  }))
  ctx.effect(() => ctx.llm.registerAdapter(['learning-test'], new Organizer(config.multi)))
  const finish = ctx.appExit
  ctx.effect(() => ctx.appReady.onReady(() => {
    void exercise(ctx, config).then(async () => {
      if (config.keepOpen) await writeFile(join(config.root, 'verified'), '')
      else finish(0)
    }).catch(error => { console.error(error); finish(1) })
  }))
}

async function exercise(ctx, { root, reopen = false, multi = false }) {
  if (!reopen && !multi && process.platform !== 'win32') await rejectClonedWeChat(root)
  const path = join(root, 'workspace')
  await mkdir(path, { recursive: true })
  const workspace = reopen ? await ctx.workspaceRegistry.resolveByPath(path) : await ctx.workspaceRegistry.create(path)
  const workspaceId = workspace.id
  const otherPath = join(root, 'other-workspace')
  await mkdir(otherPath, { recursive: true })
  const other = reopen ? await ctx.workspaceRegistry.resolveByPath(otherPath) : await ctx.workspaceRegistry.create(otherPath)
  const api = ctx.extend({ invocation: { peer: { principal: { kind: 'owner' } } } }).get('knowledgeLibrary')
  const signal = AbortSignal.timeout(65_000)
  const follow = api.followLearning({ workspaceId }, signal)
  let latest
  async function wait(predicate, reason) {
    if (latest && predicate(latest)) return latest
    for (;;) {
      const next = await follow.next()
      assert(!next.done, reason + ': ' + JSON.stringify(latest))
      latest = next.value
      if (predicate(latest)) return latest
    }
  }
  const initial = await wait(() => true, 'Learning list did not open')
  if (multi) {
    try {
      const first = biliVideo + '?p=1', second = biliVideo + '?p=2'
      const selected = [first, second, webVideo, mp4Video]
      await api.pauseLearning({ workspaceId, paused: true }, signal)
      const jobs = await api.addLearning({ workspaceId, urls: [...selected, second + '&t=15', multipleVideos, biliVideo + '?p=3'] }, signal)
      assert.equal(jobs[1].id, jobs[4].id)
      assert.notEqual(jobs[0].id, jobs[1].id)
      await api.pauseLearning({ workspaceId, paused: false }, signal)
      const settled = await wait(value => value.items.length === 6 && value.items.every(item => ['completed', 'failed'].includes(item.status)), 'Mixed sources did not settle')
      const items = selected.map(url => settled.items.find(row => row.url === url))
      assert(items.every(item => item?.status === 'completed' && item.changes.length === 2), JSON.stringify(settled))
      assert.equal(settled.items.find(row => row.url === multipleVideos).issue, 'playback-multiple-videos')
      assert.equal(settled.items.find(row => row.url === biliVideo + '?p=3').issue, 'playback-part-mismatch')
      const details = await Promise.all(items.map(item => api.detail({ workspaceId, scope: 'workspace', id: item.changes[0].id, offset: 0 }, signal)))
      assert.notEqual(details[0].evidence[0].quote, details[1].evidence[0].quote)
      assert.equal(details[0].evidence[0].videoId, 'bilibili:BV1VQbYeEE4Q:1')
      assert.equal(details[1].evidence[0].videoId, 'bilibili:BV1VQbYeEE4Q:2')
      assert.equal(details[1].evidence[0].url, second)
      assert.deepEqual(videoCitation(second, 5), { href: second + '&t=5', seeks: true })
      assert.deepEqual(videoCitation(webVideo, 5), { href: webVideo, seeks: false })
      assert.deepEqual(videoCitation(mp4Video, 5), { href: mp4Video + '#t=5', seeks: true })
      const mobile = 'https://v.douyin.com/test-link/'
      assert.deepEqual(videoCitation(mobile, 5), {
        href: mobile, seeks: false, capture: true,
      })
      const channels = 'https://weixin.qq.com/sph/test-link'
      assert.deepEqual(videoCitation('https://channels.weixin.qq.com/finder-preview/pages/sph?id=test-link', 5), {
        href: channels, seeks: false, capture: true,
      })
      assert.deepEqual(videoCitation('https://channels.weixin.qq.com/finder-preview/pages/sph?id=one&id=two', 5), {
        href: 'https://channels.weixin.qq.com/finder-preview/pages/sph?id=one&id=two', seeks: false,
      })
      const videoId = 'douyin:' + 'a'.repeat(64)
      const transcript = [
        { seconds: 0, text: '用一组真实用户问题' },
        { seconds: 3, text: '记录模型是否引用产品页面。' },
        { seconds: 9, text: '下一段与上一段之间有停顿。' },
      ]
      const collection = { sources: [{ id: videoId, url: mobile, transcriptUrl: mobile, transcript }] }
      const request = { videoId, seconds: 0, quote: '用一组真实用户问题 记录模型是否引用产品页面。', relation: 'supports' }
      assert.equal(verifyEvidence(collection, request).seconds, 0)
      assert.throws(() => verifyEvidence(collection, { ...request, quote: transcript[1].text }), { code: 'evidence-mismatch' })
      assert.throws(() => verifyEvidence(collection, { ...request, quote: request.quote + ' ' + transcript[2].text }), { code: 'evidence-mismatch' })
      const measured = mobileTranscript({ text: '测试录音', audioSeconds: 15, inferenceSeconds: 1, segments: [
        { startSeconds: 0.421, endSeconds: 5.628, text: transcript[0].text },
        { startSeconds: 5.804, endSeconds: 8.982, text: transcript[1].text },
        { startSeconds: 12.013, endSeconds: 14.672, text: transcript[2].text },
      ] })
      const ownRecording = { sources: [{ ...collection.sources[0], transcript: measured }] }
      const cited = { ...request, seconds: 0.421, quote: transcript[0].text + transcript[1].text }
      assert.equal(verifyEvidence(ownRecording, cited).seconds, 0.421)
      assert.throws(() => verifyEvidence(ownRecording, request), { code: 'evidence-mismatch' })
      assert.throws(() => verifyEvidence(ownRecording, { ...cited, quote: cited.quote + transcript[2].text }), { code: 'evidence-mismatch' })
      const firstRead = { key: '做线上获客seogeo双引擎建站', title: 'Title', author: '云鼎大数据' }
      const secondRead = { key: 'seogeo双引擎建站守住老搜索', title: 'Title', author: '云鼎大数据' }
      assert(samePhoneVideo(firstRead, secondRead))
      assert(!samePhoneVideo(firstRead, { ...secondRead, author: 'Other author' }))
      const card = { ...firstRead, captionY: 0.1, toolbar: Array(192).fill(80) }
      assert(sameSettledChannelsCard(card, { ...card, ...secondRead, captionY: 0.105 }))
      assert(!sameSettledChannelsCard(card, { ...card, captionY: 0.12 }))
      assert(!sameSettledChannelsCard(card, { ...card, toolbar: Array(192).fill(110) }))
      assert(!sameSettledChannelsCard(card, { ...card, key: '完全不同的视频作品', author: 'Other author' }))
      const check = new ChannelsCardCheck()
      assert.equal(check.observe(card, undefined), undefined)
      assert.equal(check.observe(undefined, undefined), undefined)
      assert.equal(check.observe(card, undefined), card)
      assert.equal(check.observe(undefined, undefined), undefined)
      assert.equal(check.observe(undefined, undefined), undefined)
      assert.equal(check.observe(card, undefined), undefined)
      assert.equal(check.observe(card, card), undefined)
      assert.equal(check.observe(card, undefined), undefined)
      const row = (text, left, top) => ({ text, left, top, width: .1, height: .02 })
      const results = { width: 1080, height: 2340, rows: [
        row('全部', .05, .15), row('视频', .28, .15), row('账号', .53, .15), row('时长', .62, .23),
        row('02:43', .047, .546), row('转发1万+', .044, .59), row('GEO 实操三步', .048, .62), row('超歌聊AI', .117, .67),
        row('广告', .86, .34), row('00:50', .55, .546), row('付费推广 GEO 套餐', .54, .62),
      ] }
      assert.deepEqual(channelsSearchResults(results), [{ title: 'GEO 实操三步', author: '超歌聊AI', target: [270, 1184] }])
      assert.deepEqual(channelsSearchResults({ ...results, rows: results.rows.filter(item => item.text !== '时长') }), [])
      const orderFilters = [row('不限', .08, .222), row('最新', .27, .222), row('最热', .45, .223)]
      const durationUnreadable = { ...results, rows: [...results.rows.filter(item => item.text !== '时长'), ...orderFilters] }
      assert.deepEqual(channelsSearchResults(durationUnreadable), channelsSearchResults(results))
      const player = { ...results, rows: [row('GEO:AI 时代最新获客风口＃', .287, .815),
        row('大白话讲透', .047, .816), row('GEO#GEO搜索#GEO优化', .047, .849), row('GEO 实操三步', .047, .2)] }
      assert.equal(channelsPlayerCaptionMatches(player, '大白话讲透 GE'), true)
      assert.equal(channelsPlayerCaptionMatches(player, 'GEO 实操三步'), false)
      assert.equal(channelsLabelMatches('超歌聊A', '超歌聊AI'), true)
      assert.equal(channelsLabelMatches('超歌聊A', '超歌聊科技'), false)
      assert.equal(channelsQueryMatches('Al搜索 优化 实操', 'AI搜索 优化 实操'), true)
      assert.equal(channelsQueryMatches('ge0 实操', 'GEO 实操'), true)
      assert.equal(channelsQueryMatches('AI搜索 优化', 'AI搜索 优化 实操'), false)
      assert.equal(channelsResultTitleMatches('一个人怎么从零 到一做豆包GE⋯', '一个人怎么从零到一'), true)
      assert.equal(channelsResultTitleMatches('一个人怎么从零 到一做豆包GE⋯', '一个人怎么从零到一做百度'), false)
      const stale = channelsSearchResults(results)
      const fresh = [{ title: '一个人怎么从零到一做豆包GEO', target: [810, 1184] }]
      assert.deepEqual(refreshedChannelsCandidates(stale, stale, stale), [])
      assert.deepEqual(refreshedChannelsCandidates(stale, stale, fresh), [])
      assert.deepEqual(refreshedChannelsCandidates(stale, fresh, fresh), fresh)
      const playingPreview = { ...results, rows: [...results.rows.slice(0, 4), row('＜ geo实操', .029, .08),
        row('AI搜索优化要怎', .535, .595), row('么做？怎么上…', .537, .626),
        row('小', .607, .674), row('6个月前', .748, .673)] }
      assert.equal(channelsQueryMatches(channelsSearchControls(playingPreview).field.text, 'geo 实操'), true)
      assert.equal(channelsSearchResults(playingPreview)[0]?.title, 'AI搜索优化要怎 么做？怎么上…')
      const stickyTabs = { ...playingPreview, videoTabActive: true, rows: playingPreview.rows.filter(item => item.text !== '时长') }
      assert.equal(channelsSearchResults(stickyTabs).length, 1)
      assert.deepEqual(channelsSearchResults({ ...stickyTabs, videoTabActive: false }), [])
      const nextScreen = channelsSearchResults(stickyTabs)
      assert.deepEqual(mergeChannelsCandidates(stale, [...stale, ...nextScreen]), [...stale, ...nextScreen])
      const fragment = { title: '好GEO？#财经⋯•', target: [540, 1184] }
      const fullTitle = { title: 'AI时代如何运营 好GEO？#财经⋯•', target: [540, 1184] }
      assert.deepEqual(mergeChannelsCandidates([fragment], [fullTitle]), [fullTitle])
      assert.deepEqual(mergeChannelsCandidates([fullTitle], [fragment]), [fullTitle])
      for (let index = 2; index < items.length; index++) {
        const item = items[index]
        const proof = details[index].evidence[0]
        assert.equal(proof.url, selected[index])
        assert.equal(proof.seconds, 0)
        assert.equal(typeof proof.frameSeconds, 'number', JSON.stringify({ proof, frameTimes: item.frameTimes }))
        assert(item.frameTimes.includes(proof.frameSeconds))
        const image = await api.learningFrame({ workspaceId, id: item.id, seconds: proof.frameSeconds }, signal)
        assert.equal(image.mediaType, 'image/jpeg')
        assert(Buffer.from(image.data, 'base64').length > 100)
      }
      const origin = await ctx.agents.create({ sessionId: crypto.randomUUID(), meta: { cwd: path }, agentOptions: { provider: 'learning-test', model: 'organizer' } })
      try {
        const local = (key, text) => ({ id: 'wechat-channels:' + key.repeat(64), playback: true, transcript: [{ seconds: 0, text }] })
        const accepted = await api.state.learning.addCaptured(workspaceId, 'Local recording', local('b', 'Use the product name in the answer audit.'), origin.agent, signal)
        const review = await api.state.learning.addCaptured(workspaceId, 'Review recording', local('c', 'Retained preview contains insufficient evidence.'), origin.agent, signal)
        const recordings = await wait(state => [accepted, review].every(item => state.items.some(row => row.id === item.id && row.status === 'completed')), 'Local recordings did not settle')
        const saved = recordings.items.find(item => item.id === accepted.id)
        const held = recordings.items.find(item => item.id === review.id)
        assert.equal(saved.url, undefined)
        assert.equal(saved.changes.length, 2)
        assert.equal(saved.changes[1].title, 'Recovered measurement case')
        assert.equal(saved.rejected.length, 0)
        const reconsidered = await api.detail({ workspaceId, scope: 'workspace', id: saved.changes[1].id, offset: 0 }, signal)
        assert.equal(reconsidered.evidence.length, 2)
        assert.equal(reconsidered.evidence[1].quote, 'the answer audit.')
        assert.equal(held.reviewRequired, true)
        assert.equal(held.changes.length, 0)
        assert.equal(held.rejected.length, 1)
        assert.equal((await api.learningTranscript({ workspaceId, id: held.id }, signal))[0].seconds, 0)
        const proof = (await api.detail({ workspaceId, scope: 'workspace', id: saved.changes[0].id, offset: 0 }, signal)).evidence[0]
        assert.equal(proof.learningId, accepted.id)
        assert.equal(proof.url, undefined)
      } finally { await origin.dispose() }
      assert.equal(counts().active, 0)
      console.log('Mixed videos: distinct Bilibili parts, embedded video and MP4 transcribed with linked keyframes and source timestamps')
    } finally { await follow.return() }
    return
  }
  if (reopen) {
    assert.deepEqual(initial.items.map(row => row.status).sort(), ['completed', 'completed', 'completed'])
    assert(initial.items.some(row => row.priorAttempts.some(attempt => attempt.status === 'cancelled')))
    assert(initial.items.some(row => row.priorAttempts.some(attempt => attempt.status === 'failed')))
    assert.equal(counts().highWater, 0)
    await follow.return()
    console.log('Learning queue: retained results and retry history after restart')
    return
  }
  const origin = await ctx.agents.create({ sessionId: crypto.randomUUID(), meta: { cwd: path },
    agentOptions: { provider: 'learning-test', model: 'organizer' } })
  const tool = async (name, args) => {
    const { results } = await origin.agent.ctx.tools.execute({
      agent: origin.agent, signal, calls: [{ type: 'tool-call', id: crypto.randomUUID(), name, arguments: JSON.stringify(args) }],
    })
    assert.equal(results[0].result.isError, false, JSON.stringify(results[0].result))
    return JSON.parse(results[0].result.value)
  }
  try {
    await api.pauseLearning({ workspaceId, paused: true }, signal)
    const [first, second] = await api.addLearning({ workspaceId, urls: urls.slice(0, 2) }, signal)
    const { tasks } = await tool('knowledge_learn', { video_urls: ['https://youtu.be/aaaaaaaaaaa', urls[2]] })
    assert.equal(tasks[0].id, first.id)
    const third = tasks[1]
    const held = await wait(row => row.items.length === 3, 'Three unique jobs were not queued')
    assert.equal(held.paused, true)
    assert(held.items.every(row => row.status === 'queued'))
    assert.equal((await tool('knowledge_wait_learning', { task_id: first.id })).task.status, 'queued')
    const otherQueue = api.followLearning({ workspaceId: other.id }, signal)
    try { assert.equal((await otherQueue.next()).value.items.length, 0) }
    finally { await otherQueue.return() }
    await api.pauseLearning({ workspaceId, paused: false }, signal)
    await wait(row => row.items.find(item => item.id === first.id)?.progress?.duration > 0, 'First video did not report playback progress')
    await wait(row => row.items.some(item => item.id === second.id && item.status === 'playing' && item.progress), 'Second video did not start in order')
    assert(latest.items.some(item => item.id === first.id && item.status === 'completed' && item.changes?.[0]?.kind === 'added'))
    const firstResult = latest.items.find(item => item.id === first.id)
    const { task } = await tool('knowledge_wait_learning', { task_id: first.id })
    assert.equal(task.id, first.id)
    assert.equal(task.status, 'completed')
    assert.deepEqual(task.changes, firstResult.changes)
    assert.equal(firstResult.playbackRate, 1.5)
    assert.equal(firstResult.changes.length, 2)
    assert.equal(firstResult.changes[1].title, 'Recovered measurement case')
    assert.equal(firstResult.rejected.length, 0)
    const recovered = await api.detail({ workspaceId, scope: 'workspace', id: firstResult.changes[1].id, offset: 0 }, signal)
    assert.equal(recovered.claim, 'Measurement case: ' + recovered.evidence[0].quote)
    assert.equal(recovered.evidence[0].videoId, 'aaaaaaaaaaa')
    assert.equal((await tool('knowledge_learning_action', { task_id: second.id, action: 'cancel' })).accepted, true)
    await wait(row => row.items.some(item => item.id === second.id && item.status === 'cancelled'), 'Second video did not cancel')
    await wait(row => row.items.some(item => item.id === third.id && item.issue === 'learning-agent-incomplete'), 'Third video did not retain its organizing error')
    assert.equal(await api.actLearning({ workspaceId, id: third.id, action: 'retry' }, signal), true)
    await wait(row => row.items.some(item => item.id === third.id && item.status === 'completed'), 'Retry did not use the saved third transcript')
    assert.equal(counts().opens.ccccccccccc, 1)
    await api.actLearning({ workspaceId, id: second.id, action: 'retry' }, signal)
    const complete = await wait(row => row.items.every(item => item.status === 'completed'), 'Cancelled video did not learn after retry')
    const snapshot = await tool('knowledge_learning_status', { task_id: third.id })
    assert.equal(snapshot.items[0].changes[0].kind, 'added')
    const result = snapshot.items[0].changes[0]
    const evidence = await api.detail({ workspaceId, scope: 'workspace', id: result.id, offset: 0 }, signal)
    assert.equal(evidence.evidence[0].playback, true)
    assert.equal(evidence.evidence[0].videoId, 'ccccccccccc')
    assert.equal(complete.items.find(item => item.id === second.id).priorAttempts[0].status, 'cancelled')
    assert.equal(complete.items.find(item => item.id === third.id).priorAttempts[0].status, 'failed')
    assert.equal(counts().highWater, 1)
    assert.equal(counts().active, 0)
    assert.equal(counts().opens.aaaaaaaaaaa, 2)
    assert.equal(counts().opens.bbbbbbbbbbb, 2)
    await checkPlaybackDuration(api, other.id, signal)
    console.log('Learning queue: three videos, shared admission, progress, deduplication, cancel, both retry paths, evidence and history')
  } finally {
    await follow.return()
    await origin.dispose()
  }
}

async function checkPlaybackDuration(api, workspaceId, signal) {
  const [overLimit, atLimit] = await api.addLearning({ workspaceId, urls: [overPlaybackLimitUrl, atPlaybackLimitUrl] }, signal)
  let admitted = false
  for await (const { items } of api.followLearning({ workspaceId }, signal)) {
    const over = items.find(item => item.id === overLimit.id)
    const accepted = items.find(item => item.id === atLimit.id)
    if (accepted?.status === 'playing' && accepted.progress && !admitted) {
      assert.equal(over?.status, 'failed')
      assert.equal(over.issue, 'playback-duration')
      assert.equal(accepted.progress.duration, 1800)
      admitted = true
      assert.equal(await api.actLearning({ workspaceId, id: atLimit.id, action: 'cancel' }, signal), true)
    }
    if (accepted?.status === 'cancelled') break
    assert.notEqual(accepted?.status, 'failed', JSON.stringify(accepted))
  }
  assert(admitted, 'A 30-minute video should enter playback')
}

async function rejectClonedWeChat(root) {
  const adbPath = join(root, 'adb-cloned-wechat')
  await writeFile(adbPath, `#!/bin/sh
shift 2
case "$*" in
  'shell dumpsys activity activities') printf '%s\\n' 'topResumedActivity: ActivityRecord{f123 u999 com.tencent.mm/.plugin.finder.ui.FinderShareFeedRelUI t99}' ;;
  'shell am get-current-user') printf '%s\\n' 0 ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 })
  await chmod(adbPath, 0o700)
  const device = new AndroidDevice({ adbPath, serial: 'device', sampleSeconds: 6 }, 'wechat-channels')
  const signal = AbortSignal.timeout(5000)
  await assert.rejects(device.inspectChannels(signal), { code: 'channels-cloned-wechat' })
  await assert.rejects(device.open(signal), { code: 'channels-cloned-wechat' })
}
