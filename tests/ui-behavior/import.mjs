// Importing books: the dialog, the formats, and what ends up in the project.
// Usage: node tests/ui-behavior/import.mjs [case-regex]   (after npm run build)
import { _electron as electron } from 'playwright-core'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { createRequire } from 'node:module'
import { buildProject } from '../editor-e2e/fixture.mjs'
import { writeLauncher } from '../launch.mjs'

const REPO = path.resolve(import.meta.dirname, '../..')
const FIX = path.join(REPO, 'tests/import-fixtures')
const require = createRequire(path.join(REPO, 'package.json'))
const ELECTRON = require('electron')
const JSZip = require('jszip')
const ONLY = process.argv[2] ? new RegExp(process.argv[2]) : null
const WORK = path.join(os.tmpdir(), 'leditor-ui-import')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

fs.rmSync(WORK, { recursive: true, force: true })
fs.mkdirSync(WORK, { recursive: true })
const project = path.join(WORK, 'import.bookproj')
buildProject(project)
const launcher = writeLauncher(path.join(WORK, 'launcher.js'), path.join(WORK, 'udata'))
const app = await electron.launch({ executablePath: ELECTRON, args: [launcher, project], timeout: 60_000 })
const page = await app.firstWindow()
page.setDefaultTimeout(6000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.setViewportSize({ width: 1500, height: 900 }).catch(() => {})
await page.waitForSelector('.tree__label', { timeout: 30_000 })
await wait(400)

const shot = (name) => page.screenshot({ path: path.join(WORK, `${name}.png`) })
const manifestOf = (p = project) => JSON.parse(fs.readFileSync(path.join(p, 'project.json'), 'utf8'))
const docOf = (id, p = project) => JSON.parse(fs.readFileSync(path.join(p, 'content', `${id}.json`), 'utf8'))
const textOf = (n) => (n.text !== undefined ? n.text : n.type === 'hardBreak' ? '\n' : (n.content ?? []).map(textOf).join(''))
/** "Book > Part > Chapter" of a tree, chapters with their text on demand. */
const shape = (nodes) => nodes.map((n) => (n.children?.length ? `${n.title}(${shape(n.children)})` : n.title)).join(', ')
const all = (doc, type) => {
  const out = []
  const walk = (n) => {
    if (n.type === type) out.push(n)
    n.content?.forEach(walk)
  }
  walk(doc)
  return out
}
const marked = (doc, mark) =>
  all(doc, 'text')
    .filter((t) => t.marks?.some((m) => m.type === mark))
    .map((t) => t.text)
    .join('|')

const tmp = (name, data) => {
  const p = path.join(WORK, name)
  fs.writeFileSync(p, data)
  return p
}
async function openDialog() {
  await page.locator('.toolbar__menu-btn').click()
  await page.locator('.toolbar__menu-item', { hasText: /Import a book|Импорт|Імпорт/ }).click()
  await page.waitForSelector('.import')
}
const choose = async (files) => {
  await page.locator('.import input[type=file]').setInputFiles(files)
  await page.waitForSelector('.import__files')
  await wait(50)
  await page.waitForFunction(() => !document.querySelector('.export__run')?.textContent?.includes('…'))
  for (let i = 0; i < 60 && (await page.locator('.import__file').count()) < [files].flat().length; i++) await wait(50)
  await wait(100)
}
const rows = () =>
  page.locator('.import__row').evaluateAll((els) =>
    els.map((r) => {
      const box = r.querySelector('input')
      return `${'  '.repeat(parseInt(r.style.paddingLeft) / 18)}${box.checked ? '+' : box.indeterminate ? '~' : '-'}${r.querySelector('.import__name').textContent}`
    })
  )
const close = async () => {
  await page.keyboard.press('Escape')
  await page.waitForSelector('.import', { state: 'detached' })
}
/** Import what is chosen; returns the new top-level folder. */
async function run() {
  await page.locator('.export__run').click()
  await page.waitForSelector('.import', { state: 'detached', timeout: 20_000 })
  await wait(150)
  return manifestOf().tree.at(-1)
}
async function importFiles(files) {
  await openDialog()
  await choose(files)
  return run()
}

const results = []
async function test(name, fn) {
  if (ONLY && !ONLY.test(name)) return
  const fails = []
  const eq = (got, want, what) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`)
  }
  const ok = (cond, what) => cond || fails.push(what)
  try {
    await fn({ eq, ok })
  } catch (e) {
    fails.push(`error: ${e.message.split('\n')[0]}`)
    await shot(`fail-${results.length}`)
    if (await page.locator('.import').count()) await close().catch(() => {})
  }
  results.push(fails.length === 0)
  console.log(`${fails.length ? 'FAIL' : 'ok  '} ${name}${fails.map((f) => `\n       ${f}`).join('')}`)
}

// The same document saved by Word in its five formats.
const WANT = 'Маяк на краю(Часть первая(Глава 1, Глава 2), Часть вторая(Глава 3))'
for (const ext of ['docx', 'doc', 'rtf', 'odt', 'htm']) {
  await test(`a document of Word, .${ext}`, async ({ eq, ok }) => {
    const book = await importFiles(path.join(FIX, `word.${ext}`))
    eq(shape([book]), WANT, 'tree')
    const [first, second] = book.children[0].children.map((c) => docOf(c.id))
    const text = textOf(first)
    eq(marked(first, 'bold'), 'жирный', 'bold')
    eq(marked(first, 'italic'), 'курсив', 'italic')
    eq(marked(first, 'underline'), 'подчёркнутый', 'underline')
    // A web page saved by Word shows a tracked deletion as struck text.
    eq(marked(first, 'strike'), ext === 'htm' ? 'зачёркнутый|конец.' : 'зачёркнутый', 'strike')
    if (ext !== 'htm') ok(!text.includes('конец.'), 'a tracked deletion is gone')
    eq(marked(first, 'subscript'), '2', 'subscript')
    eq(marked(first, 'superscript'), '2|[1]', 'superscript and the note')
    eq(marked(first, 'link'), 'ссылка', 'link')
    ok(text.startsWith('\tОбычный текст'), `first-line indent: ${JSON.stringify(text.slice(0, 20))}`)
    ok(text.includes('Їжак ґава є.'), 'Ukrainian letters')
    ok(text.endsWith('[1] Первая сноска: пояснение.'), `the note at the end: ${text.slice(-40)}`)
    eq(all(first, 'horizontalRule').length, 2, 'scene break and the line above notes')
    eq(first.content.filter((n) => n.attrs?.textAlign === 'right').length, 1, 'right-aligned')
    eq(all(first, 'hardBreak').length, 1, 'line break')
    eq(all(second, 'bulletList').map(textOf), ['Пункт одинПункт два'], 'bullets')
    eq(all(second, 'orderedList').map(textOf), ['ПервыйВторой'], 'numbers')
    ok(textOf(second).includes('А1 | Б1'), 'table rows')
    const third = docOf(book.children[1].children[0].id)
    eq(all(third, 'heading').map((h) => [h.attrs.level, textOf(h)]), [[2, 'Подраздел']], 'inner heading')
    ok(textOf(third).includes('Вставлено.'), 'a tracked insertion is there')
    if (ext === 'htm') return // the picture is a separate file there
    const pics = all(second, 'image')
    eq(pics.length, 1, 'picture')
    ok(fs.existsSync(path.join(project, pics[0].attrs.src)), 'picture stored')
    eq([pics[0].attrs.naturalWidth, pics[0].attrs.naturalHeight], [400, 200], 'picture size')
  })
}

await test('a book converted by Calibre: EPUB and FB2', async ({ eq, ok }) => {
  for (const ext of ['epub', 'fb2']) {
    const book = await importFiles(path.join(FIX, `calibre.${ext}`))
    eq(shape([book]), WANT, ext)
    const second = docOf(book.children[0].children[1].id)
    eq(all(second, 'image').length, 1, `${ext}: picture`)
    const first = docOf(book.children[0].children[0].id)
    eq(marked(first, 'italic'), 'курсив', `${ext}: italic`)
    ok(textOf(first).includes('Їжак ґава є.'), `${ext}: text`)
  }
})

await test('the imported book opens, is shown in the tree and can be edited', async ({ eq, ok }) => {
  await importFiles(path.join(FIX, 'word.docx'))
  await page.waitForFunction(() => document.querySelector('.editor__doc-title')?.textContent === 'Глава 1')
  await page.waitForFunction(() => document.querySelector('.ProseMirror')?.textContent?.includes('Обычный текст'))
  ok(await page.locator('.tree__label', { hasText: /^Глава 1$/ }).last().isVisible(), 'chapter visible in the tree')
  eq(await page.locator('.ProseMirror strong').first().textContent(), 'жирный', 'bold on screen')
  await shot('imported')
})

await test('importing is not counted as writing', async ({ eq }) => {
  const log = path.join(project, 'stats.json')
  const before = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : ''
  await importFiles(path.join(FIX, 'word.rtf'))
  eq(fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '', before, 'writing log')
})

await test('own export comes back the same', async ({ eq, ok }) => {
  const dir = path.join(WORK, 'exported')
  fs.mkdirSync(dir, { recursive: true })
  await app.evaluate(({ dialog }, d) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] })
  }, dir)
  const source = (await importFiles(path.join(FIX, 'word.docx'))).children[0]
  for (const format of ['docx', 'epub', 'fb2']) {
    const res = await page.evaluate(
      async ([p, format, nodeIds]) => {
        const outputDir = await window.api.dialog.pickDirectory()
        const style = {
          fontFamily: 'Georgia', fontSizePt: 12, lineHeight: 1.5, spaceBeforePt: 0, spaceAfterPt: 0, justify: false,
          hyphenation: false, pageSize: 'a4', chapterTitle: 'heading', margins: { top: 2, bottom: 2, left: 2, right: 2 }
        }
        return window.api.export.run(p, { format, granularity: 'selection', outputDir, nodeIds, style, workId: null })
      },
      [project, format, [source.id]]
    )
    const back = await importFiles(res.files.map((f) => path.resolve(dir, f)))
    const flat = (nodes) => nodes.flatMap((n) => (n.type === 'folder' ? flat(n.children) : [n]))
    const want = flat(source.children)
    const got = flat(back.children)
    eq(got.map((n) => n.title), want.map((n) => n.title), `${format}: chapters`)
    for (let i = 0; i < Math.min(got.length, want.length); i++) {
      const [a, b] = [docOf(got[i].id), docOf(want[i].id)]
      const plain = (d) => textOf(d).replace(/[\s\u00a0]+/g, '')
      // The export writes list items as lines with their number as text.
      const clean = (s) => (format !== 'epub' ? s.replace(/\u2022|(?<=\D)[12]\.(?=Первый|Второй)/g, '') : s)
      eq(clean(plain(a)), plain(b), `${format}: text of ${want[i].title}`)
      for (const m of ['bold', 'italic', 'strike', 'link']) eq(marked(a, m), marked(b, m), `${format}: ${m}`)
      eq(all(a, 'image').length, all(b, 'image').length, `${format}: pictures`)
      if (format !== 'fb2') ok(textOf(a).startsWith('\t') === textOf(b).startsWith('\t'), `${format}: indent`)
    }
  }
})

await test('EPUB: chapters and parts from the table of contents', async ({ eq, ok }) => {
  const zip = new JSZip()
  zip.file('mimetype', 'application/epub+zip')
  zip.file('META-INF/container.xml', '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>')
  zip.file('OPS/book.opf', `<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>The Long Road</dc:title></metadata>
    <manifest><item id="n" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/><item id="c" href="t/cover.xhtml" media-type="application/xhtml+xml"/>
    <item id="a" href="t/a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="t/b%20c.xhtml" media-type="application/xhtml+xml"/><item id="s" href="s.css" media-type="text/css"/><item id="i" href="i/p.png" media-type="image/png"/></manifest>
    <spine><itemref idref="c"/><itemref idref="n"/><itemref idref="a"/><itemref idref="b"/></spine></package>`)
  zip.file('OPS/nav.xhtml', `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>
    <li><a href="t/a.xhtml">Part One</a><ol><li><a href="t/a.xhtml#c1">1. Dawn</a></li><li><a href="t/a.xhtml#c2">2. Noon</a></li></ol></li>
    <li><a href="t/b%20c.xhtml">Part Two</a><ol><li><a href="t/b%20c.xhtml#c3">3. Dusk</a></li></ol></li></ol></nav></body></html>`)
  zip.file('OPS/s.css', '.it { font-style: italic } .c { text-align: center } @media print { .it { font-style: normal } }')
  zip.file('OPS/i/p.png', await (await JSZip.loadAsync(fs.readFileSync(path.join(FIX, 'word.docx')))).file('word/media/image1.png').async('nodebuffer'))
  const wrap = (b) => `<?xml version="1.0"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title/><link rel="stylesheet" href="../s.css"/></head><body>${b}</body></html>`
  zip.file('OPS/t/cover.xhtml', wrap('<div><img src="../i/p.png" alt=""/></div>'))
  zip.file('OPS/t/a.xhtml', wrap(`<h1>Part One</h1><section id="c1"><h2><span>1.</span><br/>Dawn</h2><p>It was <span class="it">early</span>.<a epub:type="noteref" href="#fn1">1</a></p><p class="c">*</p><p>Then&#160;light.</p>
    <aside epub:type="footnote" id="fn1"><p>Very early.</p></aside></section><section id="c2"><p class="c">2. Noon</p><p>Hot.</p><h3>Inside</h3><p>Cool.</p></section>`))
  zip.file('OPS/t/b c.xhtml', wrap('<h1>Part Two</h1><p>An epigraph.</p><h2 id="c3">3. Dusk</h2><p>Dark &nbsp; now.</p><script>alert(1)</script>'))
  const file = tmp('road.epub', await zip.generateAsync({ type: 'nodebuffer' }))
  await openDialog()
  await choose(file)
  eq(await rows(), ['+Part One', '  +1. Dawn', '  +2. Noon', '+Part Two', '  +Part Two', '  +3. Dusk'], 'chapters found')
  await shot('dialog-epub')
  const book = await run()
  eq(book.title, 'The Long Road', 'title')
  const [dawn, noon] = book.children[0].children.map((c) => docOf(c.id))
  eq(marked(dawn, 'italic'), 'early', 'italic by a class')
  ok(textOf(dawn).endsWith('[1] Very early.'), 'note')
  eq(all(noon, 'heading').map(textOf), ['Inside'], 'a heading inside')
  eq(textOf(noon), 'Hot.InsideCool.', 'the title is not repeated')
  ok(!JSON.stringify(book.children[1].children.map((c) => docOf(c.id))).includes('alert'), 'no scripts')
})

await test('chapters in files of their own: natural order, one book', async ({ eq }) => {
  const files = [10, 2, 1].map((n) => tmp(`${n} Road.txt`, `Text of part ${n}.\nMore of it.`))
  await openDialog()
  await choose([...files, tmp('notes.md', '# One\n\nText **bold**\n\n# Two\n\nMore')])
  eq(await rows(), ['+1 Road', '+2 Road', '+10 Road', '+notes', '  +One', '  +Two'], 'rows')
  await page.locator('.import__wide').fill('Collected')
  const book = await run()
  eq(shape([book]), 'Collected(1 Road, 2 Road, 10 Road, notes(One, Two))', 'tree')
})

await test('choosing chapters, levels and the indent', async ({ eq, ok }) => {
  await openDialog()
  await choose(path.join(FIX, 'word.docx'))
  await page.locator('.import__select').first().selectOption('1')
  eq(await rows(), ['+Часть первая', '+Часть вторая'], 'one level')
  await page.locator('.import__select').first().selectOption('0')
  eq((await rows()).length, 1, 'not split')
  await page.locator('.import__select').first().selectOption('')
  await page.locator('.import__row', { hasText: 'Глава 1' }).locator('input').click()
  eq(await rows(), ['~Часть первая', '  -Глава 1', '  +Глава 2', '+Часть вторая', '  +Глава 3'], 'one unticked')
  await page.locator('.import .switch').click()
  await page.locator('.import__row', { hasText: 'Часть вторая' }).locator('input').click()
  const book = await run()
  eq(shape([book]), 'Маяк на краю(Часть первая(Глава 2))', 'only what is ticked')
  ok(!textOf(docOf(book.children[0].children[0].id)).includes('\t'), 'no indents')
})

await test('a text in a wrong encoding is put right by hand', async ({ eq }) => {
  await openDialog()
  await choose(tmp('short.txt', Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]))) // "Привет", windows-1251
  const snippet = () => page.locator('.import__snippet').first().textContent()
  eq(await snippet(), 'Привет', 'found by itself')
  await page.locator('.import__select').nth(1).selectOption('koi8-u')
  await page.waitForFunction(() => document.querySelector('.import__snippet').textContent !== 'Привет')
  await page.locator('.import__select').nth(1).selectOption('windows-1251')
  await page.waitForFunction(() => document.querySelector('.import__snippet').textContent === 'Привет')
  await close()
})

await test('files that cannot be read say why, the others go on', async ({ eq, ok }) => {
  await openDialog()
  const docx = fs.readFileSync(path.join(FIX, 'word.docx'))
  await choose([
    tmp('a-cut.docx', docx.subarray(0, 4000)),
    tmp('b-empty.txt', ''),
    tmp('c-fake.txt', '%PDF-1.7 something'),
    tmp('d-good.txt', 'A good text.')
  ])
  eq(await page.locator('.import__file-error').count(), 3, 'three errors')
  eq(await rows(), ['+d-good'], 'the good one')
  await shot('dialog-errors')
  await close()
})

await test('a book dropped on the window', async ({ eq }) => {
  const data = await page.evaluateHandle((text) => {
    const dt = new DataTransfer()
    dt.items.add(new File([text], 'dropped.txt'))
    return dt
  }, 'Глава 1\nТекст.\nГлава 2\nЕщё текст.')
  await page.dispatchEvent('.dock', 'drop', { dataTransfer: data })
  await page.waitForSelector('.import__row')
  eq(await rows(), ['+Глава 1', '+Глава 2'], 'chapters')
  await close()
})

await test('into a new project, with none open', async ({ eq, ok }) => {
  const target = path.join(WORK, 'fresh.bookproj')
  await app.evaluate(({ dialog }, p) => {
    dialog.showSaveDialog = async (_w, o) => ((globalThis.saveName = o.defaultPath), { canceled: false, filePath: p })
  }, target)
  await page.locator('.toolbar__menu-btn').click()
  await page.locator('.toolbar__menu-item').nth(3).click()
  await page.waitForSelector('.start__actions')
  await shot('empty')
  await page.locator('.start__actions .btn').nth(2).click()
  await choose(path.join(FIX, 'word.docx'))
  eq(await page.locator('.import .export__radio').count(), 0, 'nowhere else to put it')
  await run()
  await page.waitForFunction(() => document.querySelector('.editor__doc-title')?.textContent === 'Глава 1')
  eq(shape(manifestOf(target).tree), WANT, 'the book alone in the project')
  ok((await app.evaluate(() => globalThis.saveName)).includes('Маяк на краю'), 'named after the book')
  await wait(300)
  await shot('new-project')
})

if (errors.length) console.log('page errors:', errors)
await app.close()
const bad = results.filter((r) => !r).length + (errors.length ? 1 : 0)
console.log(`\n${results.length - results.filter((r) => !r).length}/${results.length} ok`)
process.exit(bad ? 1 : 0)
