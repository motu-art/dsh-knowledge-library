/** Drive the installed plugin through the Web profile's actual command and tool registries. */
import { strict as assert } from 'node:assert'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

export const name = 'knowledge-library-web-smoke'
export const inject = ['agents', 'appReady', 'appExit', 'commands', 'tools', 'web', 'workspaceRegistry']

const videoUrl = 'https://www.youtube.com/watch?v=b_Fz1-fdNNE'
const transcriptUrl = 'https://fridgeatx.com/fridgeside/optimize-your-website-for-ai-search-an-aeo-geo-workshop/'
const quote = 'we see citations showing up in two to three days'
const secondVideo = 'https://www.youtube.com/watch?v=zzzzzzzzzzz'
const secondPage = 'https://example.org/secondary-transcript'
const thirdPage = 'https://example.org/tertiary-transcript'
const thirdVideo = 'https://www.youtube.com/watch?v=yyyyyyyyyyy'
const thirdQuote = 'The comparable test produced no video citations during the observation window.'
const secondQuote = 'Our own video was first cited five days after it was posted.'
const longTranscriptQuote = 'The later follow-up used the same prompt set.'

export function apply(ctx, config) {
  if (!config.live) {
    ctx.web.registerFetchProvider({
      id: 'knowledge-smoke',
      available: () => true,
      async fetch({ url }) {
        if (url === secondPage) {
          return { url, statusCode: 200, truncated: false, body: { kind: 'text',
            content: `## Transcript\n[00:11](${secondVideo}&t=11s) ${secondQuote}\n[37:07](${secondVideo}&t=2227s) ${longTranscriptQuote}` } }
        }
        if (url === thirdPage) {
          return { url, statusCode: 200, truncated: false, body: { kind: 'text',
            content: `## Transcript\n[00:09](${thirdVideo}&t=9s) ${thirdQuote}` } }
        }
        assert.equal(url, transcriptUrl)
        const body = config.transcriptFile
          ? { kind: 'html', content: await readFile(config.transcriptFile, 'utf8') }
          : { kind: 'text', content: `## Transcript\n[18:27](${videoUrl}&t=1107s) ${quote}.` }
        return { url, statusCode: 200, truncated: false, body }
      },
    })
  }
  const exit = ctx.appExit
  ctx.effect(() => ctx.appReady.onReady(() => {
    void exercise(ctx, config).then(() => exit(0), error => { console.error(error); exit(1) })
  }))
}

async function exercise(ctx, config) {
  const roots = [join(config.root, 'site-a'), join(config.root, 'site-b')]
  for (const root of roots) {
    await mkdir(root, { recursive: true })
    await ctx.workspaceRegistry.create(root)
  }
  const [first, second] = await Promise.all(roots.map((cwd, index) => ctx.agents.create({
    sessionId: `knowledge-fixture-${process.pid}-${index}`,
    meta: { cwd }, agentOptions: { provider: 'deepseek-official', model: 'deepseek-flash' },
  })))
  const a = first.agent
  const b = second.agent
  const signal = new AbortController().signal
  let serial = 0
  async function execute(agent, name, args) {
    const { results } = await agent.ctx.tools.execute({
      agent,
      signal,
      calls: [{ type: 'tool-call', id: `knowledge-smoke-${++serial}`, name, arguments: JSON.stringify(args) }],
    })
    assert.equal(results.length, 1)
    return results[0].result
  }
  async function tool(agent, name, args) {
    const result = await execute(agent, name, args)
    assert.equal(result.isError, false, JSON.stringify(result))
    return JSON.parse(result.value)
  }
  async function command(agent, line) {
    const execution = await ctx.commands.execute(agent, line, [], signal)
    assert.equal(execution?.result.kind, 'success', JSON.stringify(execution))
  }

  if (!config.live) {
    const call = await execute(a, 'knowledge_mobile_learn', {
      topic: 'GEO practices', count: 1, video_urls: ['https://channels.weixin.qq.com/current'],
    })
    assert.equal(call.isError, true)
    assert.match(call.error.message, /missing required property "platform"/)
    assert.equal((await tool(a, 'knowledge_inspect_channels', {})).error, 'reader-missing')
    assert.equal((await tool(a, 'knowledge_search_channels', { query: 'GEO 优化', video_limit: 2 })).error, 'reader-missing')
    assert.equal((await tool(a, 'knowledge_learn_current_channels', { topic: 'GEO practices' })).error, 'reader-missing')
    assert.equal((await tool(a, 'knowledge_mobile_learn', { topic: 'GEO practices', count: 1, platform: 'wechat-channels' })).error, 'reader-missing')
    assert.equal((await tool(a, 'knowledge_mobile_learn', { topic: 'GEO practices', count: 1, platform: 'douyin' })).error, 'adb-missing')
    assert.deepEqual((await tool(a, 'knowledge_learning_status', {})).items, [])
  }

  if (config.reopen) {
    const list = await tool(b, 'knowledge_find', { query: 'GEO' })
    assert.equal(list.personalMounted, true)
    assert.equal(list.entries.length, 1)
    assert.equal(list.entries[0].scope, 'personal')
    assert.equal((await tool(a, 'knowledge_find', { query: 'PRIVATE-EXPERIMENT' })).entries[0].scope, 'workspace')
    console.log('knowledge-library: durable workspace and personal records verified')
    return
  }

  const request = { video_url: videoUrl, transcript_url: transcriptUrl, from_seconds: 1107 }
  const imported = await tool(a, 'knowledge_import_video', request)
  assert.equal(imported.status, 'imported', JSON.stringify(imported))
  assert.equal(imported.videoId, 'b_Fz1-fdNNE')
  assert(imported.excerpts[0].text.includes(quote))
  assert.equal((await tool(a, 'knowledge_import_video', { video_url: videoUrl })).status, 'existing')
  const take = { topic: 'GEO', title: 'Podcast reuse for YouTube citations', claim: 'The speaker observed citations within two to three days in this case.',
    background: 'Track first citation separately from citation rate.',
    video_id: imported.videoId, start_seconds: 1107, quote, relation: 'supports' }
  assert.equal((await tool(a, 'knowledge_record', { ...take, quote: 'Citings are guaranteed in 24 hours.' })).error, 'evidence-mismatch')
  assert.equal((await tool(b, 'knowledge_record', take)).error, 'evidence-mismatch')
  const firstEntry = await tool(a, 'knowledge_record', take)
  assert.equal(firstEntry.change, 'added')
  assert.equal((await tool(a, 'knowledge_record', take)).change, 'duplicate')
  if (!config.live) {
    const longTranscript = await tool(a, 'knowledge_import_video', {
      video_url: secondVideo, transcript_url: secondPage, from_seconds: 2227,
    })
    assert.equal(longTranscript.status, 'imported')
    assert.deepEqual(longTranscript.excerpts, [{ seconds: 2227, text: longTranscriptQuote }])
    const revision = await tool(a, 'knowledge_record', { entry_id: firstEntry.id,
      relation: 'qualifies', video_id: 'zzzzzzzzzzz', start_seconds: 11, quote: secondQuote })
    assert.equal(revision.version, 2)
    assert.equal(revision.evidenceCount, 2)
    const original = await tool(a, 'knowledge_find', { entry_id: firstEntry.id, version: 1 })
    assert.equal(original.evidence.length, 1)
    assert.equal(original.claim, take.claim)
    await tool(a, 'knowledge_import_video', { video_url: thirdVideo, transcript_url: thirdPage })
    const dispute = await tool(a, 'knowledge_record', { entry_id: firstEntry.id, relation: 'contradicts',
      video_id: 'yyyyyyyyyyy', start_seconds: 9, quote: thirdQuote })
    assert.equal(dispute.status, 'disputed')
    assert.equal(dispute.version, 3)
    assert.equal(dispute.claim, take.claim)
  }
  const secret = await tool(a, 'knowledge_record', { ...take, title: 'PRIVATE-EXPERIMENT',
    claim: 'Private workspace note from the same case.' })
  assert.deepEqual((await tool(b, 'knowledge_find', { query: 'GEO' })).entries, [])
  await command(a, `/knowledge share ${firstEntry.id}`)
  assert.deepEqual((await tool(b, 'knowledge_find', { query: 'GEO' })).entries, [])
  await command(b, '/knowledge mount')
  const shared = await tool(b, 'knowledge_find', { entry_id: firstEntry.id, scope: 'personal' })
  assert.equal(shared.scope, 'personal')
  assert.equal(shared.evidence[0].seconds, 1107)
  assert.equal((await tool(b, 'knowledge_find', { entry_id: secret.id })).error, 'entry-missing')
  await command(b, '/knowledge unmount')
  assert.deepEqual((await tool(b, 'knowledge_find', { query: 'GEO' })).entries, [])
  await command(b, '/knowledge mount')
  console.log('knowledge-library: video evidence, private scope, sharing, and mount verified')
}
