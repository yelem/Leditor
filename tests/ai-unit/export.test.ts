import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import JSZip from 'jszip'
import { exportProject } from '../../src/main/services/export'
import type { ExportOptions } from '../../src/shared/export-types'

const text = (value: string, ...marks: string[]): object => ({ type: 'text', text: value, marks: marks.map((type) => ({ type })) })
const doc = (id: string, title: string): object => ({ id, type: 'document', title, children: [] })
const folder = (id: string, title: string, children: object[]): object => ({ id, type: 'folder', title, children })

/** Book: Part One (Chapter a, Scenes (Chapter b)), an empty part, Epilogue. */
function make(): { project: string; run: (options: Partial<ExportOptions>) => ReturnType<typeof exportProject>; out: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'leditor-export-'))
  const project = path.join(root, 'Book.bookproj')
  const out = path.join(root, 'out')
  fs.mkdirSync(path.join(project, 'content'), { recursive: true })
  fs.mkdirSync(out)
  const tree = [
    folder('p1', 'Part One', [doc('a', 'Alpha'), folder('p2', 'Scenes', [doc('b', 'Beta')])]),
    folder('p3', 'Empty part', []),
    doc('c', 'Epilogue')
  ]
  fs.writeFileSync(path.join(project, 'project.json'), JSON.stringify({ schemaVersion: 1, title: 'Book', tree, trash: [], settings: { fontFamily: 'Georgia', fontSize: 18, lineHeight: 1.5 } }))
  const write = (id: string, ...content: object[]): void =>
    fs.writeFileSync(path.join(project, 'content', `${id}.json`), JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content }] }))
  write('a', text('H'), text('2', 'subscript'), text('O and E=mc'), text('2', 'superscript'))
  write('b', text('kept '), text('old', 'deletion'), text('new', 'insertion'))
  write('c', text('end'))
  const run = (options: Partial<ExportOptions>): ReturnType<typeof exportProject> =>
    exportProject(project, { format: 'fb2', granularity: 'project', outputDir: out, ...options })
  return { project, run, out }
}
const flat = (xml: string): string => xml.replace(/<[^>]+>/g, '|').replace(/\s+/g, ' ')

test('FB2: parts are sections around their chapters, unreviewed edits are left out', async () => {
  const { run, out } = make()
  const result = await run({})
  assert.deepEqual(result.unreviewed, ['Beta'])
  const fb2 = fs.readFileSync(path.join(out, 'Book.fb2'), 'utf8')
  const body = fb2.slice(fb2.indexOf('<body>'), fb2.indexOf('</body>'))
  assert.equal(body.split('<section>').length, body.split('</section>').length)
  const order = ['Part One', 'Alpha', 'Scenes', 'Beta', 'Epilogue'].map((title) => body.indexOf(`<title><p>${title}</p></title>`))
  assert.deepEqual([...order].sort((a, b) => a - b), order)
  assert.ok(!order.includes(-1) && !body.includes('Empty part'))
  // Closed before the epilogue: both parts and the chapter in them.
  assert.equal(body.slice(order[3], order[4]).split('</section>').length - 1, 3)
  assert.match(body, /H<sub>2<\/sub>O and E=mc<sup>2<\/sup>/)
  assert.match(flat(body), /kept \|old\||kept old/)
  assert.ok(!body.includes('new'))
})

test('EPUB: the contents are nested, every part has a page', async () => {
  const { run, out } = make()
  await run({ format: 'epub' })
  const zip = await JSZip.loadAsync(fs.readFileSync(path.join(out, 'Book.epub')))
  const ncx = await zip.file('OEBPS/toc.ncx')!.async('string')
  let depth = 0
  const seen: string[] = []
  for (const m of ncx.matchAll(/<navPoint |<\/navPoint>|<navLabel><text>([^<]*)/g)) {
    if (m[0] === '<navPoint ') depth++
    else if (m[0] === '</navPoint>') depth--
    else seen.push(`${depth} ${m[1]}`)
  }
  assert.equal(depth, 0)
  assert.deepEqual(seen, ['1 Part One', '2 Alpha', '2 Scenes', '3 Beta', '1 Epilogue'])
  assert.match(await zip.file('OEBPS/ch1.xhtml')!.async('string'), /<h1 class="part">Part One<\/h1>/)
  // The list of EPUB 3 is the same tree.
  const nav = await zip.file('OEBPS/nav.xhtml')!.async('string')
  const list = nav.slice(nav.indexOf('<ol>'), nav.lastIndexOf('</ol>') + 5).replace(/\n/g, '').replace(/<a href="(\w+)\.xhtml">([^<]*)<\/a>/g, '$2')
  assert.equal(list, '<ol><li>Part One<ol><li>Alpha</li><li>Scenes<ol><li>Beta</li></ol></li></ol></li><li>Epilogue</li></ol>')
  const opf = await zip.file('OEBPS/content.opf')!.async('string')
  assert.match(opf, /version="3\.0"/)
  assert.match(opf, /<meta property="dcterms:modified">\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ<\/meta>/)
})

test('Word: headings go by depth, no made-up author', async () => {
  const { run, out } = make()
  await run({ format: 'docx' })
  const zip = await JSZip.loadAsync(fs.readFileSync(path.join(out, 'Book.docx')))
  const xml = await zip.file('word/document.xml')!.async('string')
  const headings = [...xml.matchAll(/<w:pStyle w:val="Heading(\d)"\/>.*?<w:t[^>]*>([^<]*)/g)].map((m) => `${m[1]} ${m[2]}`)
  assert.deepEqual(headings, ['1 Part One', '2 Alpha', '2 Scenes', '3 Beta', '1 Epilogue'])
  assert.match(xml, /w:vertAlign w:val="superscript"/)
  assert.match(await zip.file('word/styles.xml')!.async('string'), /<w:docDefaults>.*<w:lang w:val="\w\w-\w\w"/s)
  assert.ok(!(await zip.file('docProps/core.xml')!.async('string')).includes('Un-named'))
})

test('without part titles: the chapters alone; a folder of its own is the book', async () => {
  const { run, out } = make()
  const { DEFAULT_EXPORT_STYLE } = await import('../../src/shared/export-types')
  await run({ style: { ...DEFAULT_EXPORT_STYLE, partTitles: false } })
  assert.ok(!fs.readFileSync(path.join(out, 'Book.fb2'), 'utf8').includes('Part One'))
  await run({ granularity: 'perFolder' })
  const part = fs.readFileSync(path.join(out, 'Part One.fb2'), 'utf8')
  assert.equal(part.split('<section><title><p>').length - 1, 3)
  assert.ok(!part.includes('<section><title><p>Part One'))
})

test('files that are there are not replaced without a word', async () => {
  const { run, out } = make()
  fs.writeFileSync(path.join(out, 'Epilogue.fb2'), 'mine')
  const asked = await run({ granularity: 'perChapter' })
  assert.deepEqual([asked.files, asked.existing], [[], ['Epilogue.fb2']])
  assert.deepEqual(fs.readdirSync(out), ['Epilogue.fb2'])
  assert.equal((await run({ granularity: 'perChapter', replace: true })).files.length, 3)
  assert.notEqual(fs.readFileSync(path.join(out, 'Epilogue.fb2'), 'utf8'), 'mine')
  assert.ok(!fs.readdirSync(out).some((name) => name.endsWith('.tmp')))
})

test('a chapter that is missing or damaged stops the export', async () => {
  const { project, run, out } = make()
  fs.writeFileSync(path.join(project, 'content', 'b.json'), '{"type"')
  await assert.rejects(run({}), /Beta/)
  fs.rmSync(path.join(project, 'content', 'b.json'))
  await assert.rejects(run({}), /Beta/)
  assert.deepEqual(fs.readdirSync(out), [])
})

test('the first line of every paragraph is moved in when asked', async () => {
  const { run, out } = make()
  const { DEFAULT_EXPORT_STYLE } = await import('../../src/shared/export-types')
  const indents = async (firstLineIndent: boolean): Promise<number> => {
    await run({ format: 'docx', replace: true, style: { ...DEFAULT_EXPORT_STYLE, firstLineIndent } })
    const zip = await JSZip.loadAsync(fs.readFileSync(path.join(out, 'Book.docx')))
    return (await zip.file('word/document.xml')!.async('string')).split('w:firstLine=').length - 1
  }
  assert.equal(await indents(false), 0)
  assert.ok((await indents(true)) > 0)
})
