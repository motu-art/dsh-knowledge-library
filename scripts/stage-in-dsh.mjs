/** Stage the plugin into a separate checkout of the qualified DSH revision. */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const expectedRevision = 'da0d9842537f4ce472691d53ad9467eaa5a0b0a8'
const source = fileURLToPath(new URL('..', import.meta.url))
const args = process.argv.slice(2)
if (args.length !== 1) throw new Error('Usage: node scripts/stage-in-dsh.mjs <clean DSH checkout>')
const checkout = realpathSync(args[0])
const git = (...argv) => execFileSync('git', ['-C', checkout, ...argv], { encoding: 'utf8' }).trim()
if (git('rev-parse', '--show-toplevel') !== checkout) throw new Error('Select the root of the DSH checkout.')
if (git('rev-parse', 'HEAD') !== expectedRevision) throw new Error(`Check out DSH ${expectedRevision} first.`)
if (git('status', '--porcelain') !== '') throw new Error('Use a clean DSH checkout so local changes stay intact.')

const directory = 'packages/experimental/knowledge-library'
const snapshot = 'snapshots/session/knowledge-library'
for (const path of [directory, snapshot]) {
  if (existsSync(join(checkout, path))) throw new Error(`The DSH checkout already has ${path}.`)
}

// Prepare the integration changes before copying any files.
const edits = new Map()
function insert(file, anchor, addition) {
  const contents = readFileSync(join(checkout, file), 'utf8')
  if (contents.split(anchor).length !== 2) throw new Error(`Cannot locate the expected insertion point in ${file}.`)
  edits.set(file, contents.replace(anchor, `${anchor}\n${addition}`))
}
insert('tsconfig.host.json', '    { "path": "./packages/experimental/session-search" },',
  `    { "path": "./${directory}/tsconfig.host.json" },`)
insert('tsconfig.client.json', '    { "path": "./packages/experimental/client-ui-sidechat/tsconfig.client.json" },',
  `    { "path": "./${directory}/tsconfig.client.json" },`)
insert('tsconfig.base.json', '      "@deepseek-ai/dsh-client-ui-sidechat/types": ["./packages/experimental/client-ui-sidechat/src/types.ts"],', [
  `      "@deepseek-ai/dsh-knowledge-library": ["./${directory}/src/index.ts"],`,
  `      "@deepseek-ai/dsh-knowledge-library/client": ["./${directory}/src/client/index.tsx"],`,
  `      "@deepseek-ai/dsh-knowledge-library/types": ["./${directory}/src/types.ts"],`,
].join('\n'))
insert('scripts/experimental-package-policy.ts', "  'packages/experimental/llm-mock': '@deepseek-ai/dsh-llm-mock',",
  `  '${directory}': '@deepseek-ai/dsh-knowledge-library',`)

const lockPath = 'pnpm-lock.yaml'
const lock = readFileSync(join(checkout, lockPath), 'utf8')
const importer = readFileSync(join(source, 'scripts/dsh-lock-importer.yaml'), 'utf8')
const imports = [...lock.matchAll(/^  (packages\/experimental\/[^ :]+):$/gm)].map(match => match[1])
const next = imports.filter(path => path > directory).sort()[0]
if (next === undefined || imports.includes(directory) || !importer.startsWith(`  ${directory}:\n`)) {
  throw new Error('Cannot place the plugin importer in the pinned DSH lockfile.')
}
const anchor = `\n  ${next}:\n`
edits.set(lockPath, lock.replace(anchor, `\n${importer}${anchor}`))

for (const path of ['src', 'locale', 'tests', 'android', 'README.md', 'README.zh.md', 'LICENSE', 'package.json',
  'cordis.patch.yml', 'tsconfig.json', 'tsconfig.host.json', 'tsconfig.client.json', 'tsdown.config.ts']) {
  cpSync(join(source, path), join(checkout, directory, path), { recursive: true, errorOnExist: true, force: false })
}
cpSync(join(source, 'snapshots/knowledge-library'), join(checkout, snapshot), { recursive: true, errorOnExist: true, force: false })
for (const [path, contents] of edits) writeFileSync(join(checkout, path), contents)
console.log(`Staged ${directory} in DSH ${expectedRevision.slice(0, 7)}.`)
