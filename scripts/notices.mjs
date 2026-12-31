// npm run notices: writes THIRD-PARTY-NOTICES.txt, the licences of everything
// the app and the site contain. Run it when the dependencies change.
// With --check it writes nothing and fails when the file is out of date.
import { execSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
/** Built into the app or the site, though installed as development dependencies. */
const BUILT_IN = ['react', 'react-dom', 'scheduler', '@fontsource-variable/bricolage-grotesque', '@fontsource-variable/figtree', 'buffer', 'path-browserify', '@noble/hashes']

const list = execSync('npm ls --omit=dev --all --parseable', { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
const dirs = [...new Set([...list.trim().split(/\r?\n/).slice(1), ...BUILT_IN.map((n) => join(root, 'node_modules', n))])]

/** Licence text -> the packages that come with it. */
const texts = new Map([[readFileSync(join(root, 'scripts/licenses/lucide.txt'), 'utf8'), ['Lucide icons']]])
for (const dir of dirs) {
  if (!existsSync(join(dir, 'package.json'))) continue
  const { name, version, license, author } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  if (!name || name.startsWith('@types/')) continue
  const file = readdirSync(dir).find((f) => /^(licen[sc]e|copying)/i.test(f))
  const by = typeof author === 'string' ? author.replace(/\s*[<(].*/, '') : author?.name
  const text = file ? readFileSync(join(dir, file), 'utf8') : `License: ${license}${by ? `\nAuthor: ${by}` : ''}`
  const clean = text.replace(/\r\n/g, '\n').trim()
  texts.set(clean, [...(texts.get(clean) ?? []), `${name} ${version}`])
}

const parts = [...texts].map(([text, names]) => [[...new Set(names)].sort().join(', '), text])
parts.sort(([a], [b]) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1))
const line = '-'.repeat(78)
const target = join(root, 'THIRD-PARTY-NOTICES.txt')
const made = `Leditor is made with the work of others. Their licences follow.\nElectron and Chromium come with their own: LICENSE.electron.txt and LICENSES.chromium.html.\n\n${parts
    .map(([names, text]) => `${line}\n${names}\n${line}\n\n${text.trim()}\n`)
    .join('\n')}`
if (!process.argv.includes('--check')) writeFileSync(target, made)
else if (readFileSync(target, 'utf8').replace(/\r\n/g, '\n') !== made) {
  console.error('THIRD-PARTY-NOTICES.txt is out of date: npm run notices')
  process.exit(1)
}
console.log(`${dirs.length} packages, ${parts.length} licence texts`)
