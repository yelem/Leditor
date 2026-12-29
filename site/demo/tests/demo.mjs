// Checks of the browser demo in an installed Chromium browser.
// Usage: node site/demo/tests/demo.mjs [case-regex]   (after npm run demo:build)
// DEMO_BROWSER=msedge picks another installed browser.
import { chromium } from 'playwright-core'
import JSZip from 'jszip'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { serve } from './serve.mjs'

const ONLY = process.argv[2] ? new RegExp(process.argv[2]) : null
const BOOK = '/documents/My Books.bookproj'
const SHOTS = fs.mkdtempSync(path.join(os.tmpdir(), 'leditor-demo-'))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

const server = await serve()
const browser = await chromium.launch({ channel: process.env.DEMO_BROWSER ?? 'chrome' })
const cases = []
const run = (name, fn, options = {}) => (!ONLY || ONLY.test(name)) && cases.push({ name, fn, ...options })

/** A fresh visit per case: nothing may be left over from another one. */
async function visit({ name, fn, query = '', context = {} }) {
  const fails = []
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US', ...context })
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => fails.push(`page error: ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && fails.push(`console: ${m.text()}`))
  page.on('request', (r) => !/^(blob:|data:)/.test(r.url()) && !r.url().startsWith(server.home) && fails.push(`asked for ${r.url()}`))
  const eq = (a, b, what) => JSON.stringify(a) !== JSON.stringify(b) && fails.push(`${what}: ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`)
  const ok = (v, what) => !v && fails.push(what)
  try {
    await page.goto(server.url + query)
    await page.waitForSelector('.ProseMirror')
    await fn({
      page, eq, ok,
      row: (title) => page.locator('.tree__row', { has: page.locator('.tree__label', { hasText: new RegExp(`^${title}$`) }) }),
      titles: () => page.locator('.tree__label').allTextContents(),
      /** What is stored, asked through the program's own bridge. */
      text: (id) => page.evaluate(async ([book, doc]) => JSON.stringify(await window.api.document.load(book, doc)), [BOOK, id]),
      shot: (file) => page.screenshot({ path: path.join(SHOTS, file) })
    })
  } catch (e) {
    fails.push(e.message.split('\n')[0])
    await page.screenshot({ path: path.join(SHOTS, `${name}-failed.png`) }).catch(() => {})
  }
  await ctx.close()
  console.log(`${fails.length ? 'FAIL' : 'ok  '} ${name}`)
  for (const f of fails) console.log(`       ${f}`)
  return fails.length === 0
}

run('opens-on-the-book', async ({ page, eq, ok, titles, shot }) => {
  eq(await page.locator('.editor__doc-title').textContent(), 'The Lamp Room', 'open chapter')
  ok((await titles()).includes('Part Two: The Mainland'), 'the tree is there')
  eq(await page.locator('.modal, .export').count(), 0, 'no window in the way')
  await wait(500)
  await shot('text.png')
})

run('typing-is-kept', async ({ page, eq, row, text }) => {
  await page.locator('.ProseMirror p').first().click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('End')
  await page.keyboard.press('Control+b')
  await page.keyboard.type(' Bold words')
  await row('Low Tide').click()
  await page.waitForFunction(() => document.querySelector('.editor__doc-title')?.textContent === 'Low Tide')
  await row('The Lamp Room').click()
  await page.waitForFunction(() => document.querySelector('.ProseMirror')?.textContent.includes('Bold words'))
  const bold = []
  JSON.parse(await text('ch1'), (_k, v) => (v?.marks?.some((m) => m.type === 'bold') && bold.push(v.text), v))
  eq(bold, [' Bold words'], 'stored as bold')
})

run('starts-afresh', async ({ page, ok, text }) => {
  await page.locator('.ProseMirror p').first().click()
  await page.keyboard.type('Gone after reload')
  await wait(1000)
  ok((await text('ch1')).includes('Gone after'), 'stored for this visit')
  await page.reload()
  await page.waitForSelector('.ProseMirror')
  ok(!(await text('ch1')).includes('Gone after'), 'the book is as it was')
  ok((await page.locator('.editor__scroll .ProseMirror').textContent()).includes('The letter had come'), 'and is shown')
})

run('tree', async ({ page, eq, ok, row, titles }) => {
  await row('Fog').dragTo(row('The Storm Signal'), { targetPosition: { x: 60, y: 24 } })
  await wait(300)
  const order = (await titles()).filter((t) => ['Fog', 'The Storm Signal'].includes(t))
  eq(order, ['The Storm Signal', 'Fog'], 'a chapter was dragged below the next one')
  await row('Landfall').click()
  await page.keyboard.press('Delete')
  await wait(400)
  const confirm = page.locator('.modal button').last()
  if (await confirm.count()) await confirm.click()
  await wait(300)
  const { trash } = await page.evaluate(async (b) => (await window.api.project.openPath(b)).manifest, BOOK)
  eq(trash.length, 1, 'one thing in the trash')
  const back = await page.evaluate(([b, id]) => window.api.trash.restore(b, id), [BOOK, 'ch7'])
  eq(back.trash.length, 0, 'restored')
  const made = await page.evaluate((b) => window.api.tree.create(b, 'part2', 'document', 'Epilogue'), BOOK)
  ok(await page.evaluate(([b, id]) => window.api.document.load(b, id), [BOOK, made.nodeId]), 'a new chapter has its file')
})

run('search', async ({ page, ok }) => {
  const found = await page.evaluate((b) => window.api.project.search(b, 'causeway', false), BOOK)
  ok(JSON.stringify(found).includes('ch2'), 'found in chapter two')
})

run('canvas', async ({ page, eq, ok, shot }) => {
  await page.locator('.center-tabs__tab').last().click()
  await page.waitForSelector('.canvas__stage[data-ready]')
  // While the change of the view is animated, the page takes no clicks.
  await page.waitForFunction(() => !document.activeViewTransition)
  const count = () => page.evaluate(async (b) => (await window.api.canvas.load(b, 'cv1')).length, BOOK)
  const before = await count()
  ok(before > 40, 'the map is drawn')
  const box = await page.locator('.canvas__stage').boundingBox()
  await page.mouse.dblclick(box.x + 420, box.y + 90)
  await page.waitForSelector('.cv-rich__edit')
  await page.keyboard.type('New thought')
  await page.keyboard.press('Escape')
  await wait(1200)
  eq(await count(), before + 1, 'a text was added and stored')
  await shot('canvas.png')
})

run('pictures', async ({ page, eq, ok }) => {
  await page.locator('.ProseMirror p').first().click()
  const saved = await page.evaluate(async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 40, height: 30 })
    c.getContext('2d').fillRect(0, 0, 40, 30)
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
    const transfer = new DataTransfer()
    transfer.items.add(new File([blob], 'a.png', { type: 'image/png' }))
    document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }))
    await new Promise((r) => setTimeout(r, 1200))
    const img = document.querySelector('.ProseMirror img[src^="blob:"]')
    return img ? [img.src.slice(0, 5), img.naturalWidth] : null
  })
  ok(saved, 'the pasted picture is in the chapter')
  if (saved) eq(saved, ['blob:', 40], 'and is shown')
})

for (const format of ['docx', 'epub', 'fb2']) {
  run(`export-${format}`, async ({ page, eq, ok }) => {
    const [file, result] = await Promise.all([
      page.waitForEvent('download'),
      page.evaluate(async ([b, f]) => window.api.export.run(b, { format: f, granularity: 'project', outputDir: await window.api.dialog.pickDirectory() }), [BOOK, format])
    ])
    eq([file.suggestedFilename(), result.files.length], [`My Books.${format}`, 1], 'file')
    const data = fs.readFileSync(await file.path())
    let words = data.toString('utf8')
    if (format !== 'fb2') {
      const zip = await JSZip.loadAsync(data)
      words = (await Promise.all(Object.values(zip.files).filter((f) => /xml|xhtml/.test(f.name)).map((f) => f.async('string')))).join('')
    }
    ok(words.includes('hundred and twelve steps') && words.includes('Clockmaker'), 'holds the whole book')
  })
}

run('export-many', async ({ page, eq }) => {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate((b) => window.api.export.run(b, { format: 'docx', granularity: 'perChapter', outputDir: '/Downloads' }), BOOK)
  ])
  const zip = await JSZip.loadAsync(fs.readFileSync(await file.path()))
  eq([file.suggestedFilename(), Object.keys(zip.files).length], ['Leditor.zip', 9], 'one archive with every chapter')
})

run('backups', async ({ page, ok, text }) => {
  const id = (await page.evaluate((b) => window.api.backup.snapshot(b, 'manual'), BOOK)).id
  await page.evaluate((b) => window.api.document.save(b, 'ch2', { type: 'doc', content: [] }), BOOK)
  ok(!(await text('ch2')).includes('causeway'), 'emptied')
  await page.evaluate(([b, i]) => window.api.backup.restore(b, i), [BOOK, id])
  ok((await text('ch2')).includes('causeway'), 'and restored')
})

run('copied-pictures', async ({ page, eq, text }) => {
  // A chapter with words and a picture, copied whole and pasted at its end.
  await page.evaluate(async (b) => {
    const c = Object.assign(document.createElement('canvas'), { width: 40, height: 30 })
    c.getContext('2d').fillRect(0, 0, 40, 30)
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
    const { src } = await window.api.project.saveImage(b, new Uint8Array(await blob.arrayBuffer()))
    const p = (words) => ({ type: 'paragraph', content: [{ type: 'text', text: words }] })
    await window.api.document.save(b, 'ch6', { type: 'doc', content: [p('Before'), { type: 'image', attrs: { src } }, p('After')] })
  }, BOOK)
  await page.locator('.tree__label', { hasText: 'The Storm Signal' }).click()
  await page.waitForSelector('.ProseMirror img[src^="blob:"]')
  await page.locator('.ProseMirror p', { hasText: 'After' }).click()
  for (const key of ['Control+a', 'Control+c', 'Control+End', 'Control+v']) await page.keyboard.press(key)
  await wait(1200)
  eq((await text('ch6')).match(/"images\/[a-f0-9]+\.png"/g)?.length, 2, 'pictures after the paste')
}, { context: { permissions: ['clipboard-read', 'clipboard-write'] } })

run('desktop-things-hidden', async ({ page, eq, shot }) => {
  await page.locator('.toolbar button').nth(-2).click()
  await page.waitForSelector('.settings__nav-item')
  eq(await page.locator('.settings__nav-item:visible').count(), 4, 'tabs of the settings')
  eq(await page.locator('[data-desktop]:visible').count(), 0, 'marked things on show')
  await shot('settings.png')
})

run('bar', async ({ page, eq, ok }) => {
  const note = page.locator('.demo-bar span')
  ok((await note.textContent()).startsWith('This is a demo'), 'in the language of the interface')
  await page.locator('.toolbar button').nth(-2).click()
  await page.locator('.settings select').first().selectOption('ru')
  await page.waitForFunction(() => document.querySelector('.demo-bar span').textContent.startsWith('Это демо'))
  eq(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true, 'the page does not scroll')
})

run('export-window', async ({ page, eq }) => {
  await page.getByText('Project', { exact: true }).first().click()
  await page.getByText('Export...', { exact: false }).or(page.getByText('Export…')).first().click()
  await page.waitForSelector('.export__footer')
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('.export__footer .btn').last().click()])
  eq(/\.(docx|epub|fb2|zip)$/.test(file.suggestedFilename()), true, 'the button of the window gives a file')
})

run('open-lists-projects', async ({ page, eq }) => {
  await page.evaluate(() => window.api.project.create())
  const opened = page.evaluate(async () => (await window.api.project.open()).manifest.title)
  // The visit may end before the answer: then the click is what is reported.
  opened.catch(() => undefined)
  await page.locator('.demo-pick button', { hasText: 'My Books' }).click()
  eq(await opened, 'My Books', 'the chosen one')
})

run('new-projects', async ({ page, eq }) => {
  const paths = await page.evaluate(async () => [(await window.api.project.create()).projectPath, (await window.api.project.create()).projectPath])
  eq(new Set(paths).size, 2, 'the second does not replace the first')
})

run('assistant-stays-off', async ({ page, eq }) => {
  const ai = await page.evaluate(async () => {
    const s = await window.api.settings.get()
    const profile = { id: 'x', name: 'x', kind: 'openai', baseUrl: 'https://example.com', model: 'x' }
    return (await window.api.settings.set({ ...s, ai: { ...s.ai, enabled: true, activeProfileId: 'x', profiles: [profile] } })).ai
  })
  eq([ai.enabled, ai.profiles.length], [false, 0], 'cannot be switched on')
})

run('ukrainian-and-dark', async ({ page, eq, shot }) => {
  eq(await page.evaluate(async () => (({ language, theme }) => [language, theme])(await window.api.settings.get())), ['uk', 'dark'], 'settings')
  await wait(300)
  await shot('uk-dark.png')
}, { query: '?lang=uk&theme=dark' })

run('language-of-the-browser', async ({ page, eq }) => {
  eq(await page.evaluate(async () => (await window.api.settings.get()).language), 'de', 'language')
}, { context: { locale: 'de-AT' } })

const passed = []
// Four visits side by side.
const queue = [...cases]
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) passed.push(await visit(queue.shift())) }))
await browser.close()
server.close()
console.log(`\n${passed.filter(Boolean).length}/${passed.length} passed, pictures in ${SHOTS}`)
process.exit(passed.every(Boolean) ? 0 : 1)
