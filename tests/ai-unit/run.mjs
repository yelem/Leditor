// Unit tests of the AI layer (proofreading filter, effort, ChatGPT plan
// OAuth/session/provider) against fakes — no network, no real secrets.
// Each *.test.ts is bundled with esbuild (path aliases resolved, `electron`
// replaced by a stub) and run with node:test. See README.md.
// Usage: node tests/ai-unit/run.mjs [file-regex]
import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

const HERE = import.meta.dirname
const REPO = path.resolve(HERE, '../..')
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'leditor-ai-unit-'))
const ONLY = process.argv[2] ? new RegExp(process.argv[2]) : null

const entries = fs
  .readdirSync(HERE)
  .filter((f) => f.endsWith('.test.ts') && (!ONLY || ONLY.test(f)))
  .map((f) => path.join(HERE, f))

await build({
  entryPoints: entries,
  outdir: OUT,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: 'inline',
  logLevel: 'warning',
  outExtension: { '.js': '.mjs' },
  alias: {
    '@shared': path.join(REPO, 'src/shared'),
    '@renderer': path.join(REPO, 'src/renderer/src'),
    electron: path.join(HERE, 'electron-stub.ts')
  },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" }
})

const files = fs.readdirSync(OUT).filter((f) => f.endsWith('.mjs')).map((f) => path.join(OUT, f))
const res = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...files], {
  stdio: 'inherit',
  env: { ...process.env, LEDITOR_AI_UNIT_TMP: OUT }
})
fs.rmSync(OUT, { recursive: true, force: true })
process.exit(res.status ?? 1)
