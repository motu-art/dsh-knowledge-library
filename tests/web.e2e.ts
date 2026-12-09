/** Keyless integration coverage through the shipped Web profile. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execa } from 'execa'
import { expect, it } from 'vitest'

it('persists cited knowledge and exposes only explicitly shared entries to mounted workspaces', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-knowledge-library-'))
  const plugin = new URL('../lib/index.js', import.meta.url).href
  const fixture = new URL('./fixtures/web-smoke.mjs', import.meta.url).href
  const cli = fileURLToPath(new URL('../../../../apps/cli/lib/bin.js', import.meta.url))
  const patch = join(root, 'knowledge.patch.yml')
  const home = join(root, 'home')
  try {
    for (const reopen of [false, true]) {
      await writeFile(patch, [
        '- id: hmr', '  disabled: true',
        '- id: web', '  config: { fetchProvider: knowledge-smoke }',
        '- insert:', `    - name: ${JSON.stringify(plugin)}`,
        `      config: ${JSON.stringify({ android: { adbPath: join(root, 'missing-adb'), channelsPlayerPath: join(root, 'missing-player') } })}`,
        `    - name: ${JSON.stringify(fixture)}`,
        `      config: ${JSON.stringify({ root, reopen })}`, '',
      ].join('\n'))
      const result = await execa(process.execPath, [cli, '--profile', 'web', '--patch', patch, '--no-open', '--port', '0'], {
        cwd: root, env: { DSH_HOME: home, DSH_AGENTS_HOME: join(root, 'agents'), DSH_TELEMETRY_DISABLED: '1', DSH_TOOLS_MODE: 'native' },
        reject: false, stdin: 'pipe', timeout: 45_000,
      })
      expect(result.exitCode, result.stderr).toBe(0)
      expect(result.stdout).toContain(reopen ? 'durable workspace and personal records verified'
        : 'video evidence, private scope, sharing, and mount verified')
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 100_000)
