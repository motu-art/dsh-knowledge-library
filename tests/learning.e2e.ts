/** Exercise the Web-profile queue with local spoken video fixtures and SenseVoice. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execa } from 'execa'
import { expect, it } from 'vitest'

const { DSH_KNOWLEDGE_TEST_MODELS: models, DSH_KNOWLEDGE_TEST_MEDIA: media,
  DSH_KNOWLEDGE_TEST_CHROMIUM: executablePath, DSH_KNOWLEDGE_TEST_MP4: mp4 } = process.env

async function exerciseQueue(multi: boolean, attempts: boolean[]) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-knowledge-learning-'))
  const cli = fileURLToPath(new URL('../../../../apps/cli/lib/bin.js', import.meta.url))
  const plugin = new URL('../lib/index.js', import.meta.url).href
  const fixture = new URL('./fixtures/learning-smoke.mjs', import.meta.url).href
  const patch = join(root, 'learning.patch.yml')
  try {
    for (const reopen of attempts) {
      await writeFile(patch, [
        '- id: hmr', '  disabled: true',
        '- id: agent-default-model', '  config: { provider: learning-test, model: organizer }',
        '- insert:', '    - name: "@deepseek-ai/dsh-experimental-speech-to-text"',
        '      config: { defaultProvider: learning-test-asr }',
        `    - name: ${JSON.stringify(plugin)}`,
        `      config: ${JSON.stringify({ playback: { executablePath, segmentSeconds: 5 } })}`,
        `    - name: ${JSON.stringify(fixture)}`,
        `      config: ${JSON.stringify({ root, reopen, multi })}`, '',
      ].join('\n'))
      const result = await execa(process.execPath, [cli, '--profile', 'web', '--patch', patch, '--no-open', '--port', '0'], {
        cwd: root, env: { DSH_HOME: join(root, 'home'), DSH_AGENTS_HOME: join(root, 'agents'), DSH_TELEMETRY_DISABLED: '1', DSH_TOOLS_MODE: 'native' },
        reject: false, stdin: 'pipe', timeout: 75_000,
      })
      expect(result.exitCode, result.stderr).toBe(0)
      expect(result.stdout).toContain(multi ? 'Mixed videos: distinct Bilibili parts, embedded video and MP4 transcribed with linked keyframes and source timestamps' : reopen ? 'retained results and retry history after restart'
        : 'three videos, shared admission, progress, deduplication, cancel, both retry paths, evidence and history')
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

it.skipIf(!models || !media || !executablePath)('processes three videos through one queue and restores their history',
  () => exerciseQueue(false, [false, true]), 155_000)

it.skipIf(!models || !media || !executablePath || !mp4)('retains Bilibili part identities and webpage and MP4 evidence',
  () => exerciseQueue(true, [false]), 80_000)
