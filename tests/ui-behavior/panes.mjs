// Chapters side by side in the editor, their zoom, and the trash at the bottom
// of the left side. See README.md.
// Usage: node tests/ui-behavior/panes.mjs [case-regex]   (after npm run build)
import { _electron as electron } from 'playwright-core'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { createRequire } from 'node:module'
import { buildProject } from '../editor-e2e/fixture.mjs'

const REPO = path.resolve(import.meta.dirname, '../..')
const ELECTRON = createRequire(path.join(REPO, 'package.json'))('electron')
const ONLY = process.argv[2] ? new RegExp(process.argv[2]) : null
const WORK = path.join(os.tmpdir(), 'leditor-ui-panes')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

fs.rmSync(WORK, { recursive: true, force: true })
fs.mkdirSync(WORK, { recursive: true })
const project = path.join(WORK, 'panes.bookproj')
buildProject(project)
const launcher = path.join(WORK, 'launcher.js')
fs.writeFileSync(
  launcher,
  `const { app } = require('electron'); app.setPath('userData', ${JSON.stringify(path.join(WORK, 'udata'))}); require(${JSON.stringify(path.join(REPO, 'out/main/index.js'))});\n`
)
const app = await electron.launch({ executablePath: ELECTRON, args: [launcher, project], timeout: 60_000 })
const page = await app.firstWindow()
page.setDefaultTimeout(5000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.setViewportSize({ width: 1500, height: 850 }).catch(() => {})
await page.waitForSelector('.tree__label', { timeout: 30_000 })
await wait(400)

const row = (title) => page.locator('.tree__label', { hasText: new RegExp(`^${title}$`) }).first()
/** Panes as on screen: left to right, the active one in brackets. */
const layout = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('.editor__pane')]
      .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
      .map((p) => {
        const t = p.querySelector('.editor__doc-title')?.textContent ?? '-'
        return p.classList.contains('is-active') ? `[${t}]` : t
      })
      .join(' ')
  )
const paneOf = (title) =>
  page.locator('.editor__pane', { has: page.locator('.editor__doc-title', { hasText: new RegExp(`^${title}$`) }) })
const settled = async (want) => {
  for (let i = 0; i < 40 && (await layout()) !== want; i++) await wait(50)
  // The text of every pane is in.
  await page.waitForFunction(() => [...document.querySelectorAll('.editor__scroll')].every((s) => s.dataset.ready))
  return layout()
}
const fileText = (id) => {
  const texts = []
  const walk = (n) => (n.text ? texts.push(n.text) : (n.content ?? []).forEach(walk))
  walk(JSON.parse(fs.readFileSync(path.join(project, 'content', `t-${id}.json`), 'utf8')))
  return texts.join('')
}
/** Drag with the real mouse: `at` is the share of the target's width. */
async function drag(from, to, at, look) {
  const a = await from.boundingBox()
  const b = await to.boundingBox()
  await page.mouse.move(a.x + Math.min(30, a.width / 2), a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(a.x + 40, a.y + a.height / 2 + 4, { steps: 3 })
  await page.mouse.move(b.x + b.width * at, b.y + b.height / 2, { steps: 8 })
  await wait(120)
  const seen = await look?.()
  await page.mouse.up()
  await wait(150)
  return seen
}
const zoomOf = (title) => paneOf(title).locator('.editor__status-zoom').textContent()
const shot = (name) => page.screenshot({ path: path.join(WORK, `${name}.png`) })

const results = []
async function run(name, fn) {
  if (ONLY && !ONLY.test(name)) return
  const fails = []
  const eq = (got, want, what) => {
    if (got !== want) fails.push(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`)
  }
  const ok = (cond, what) => cond || fails.push(what)
  try {
    await fn({ eq, ok })
  } catch (e) {
    fails.push(`error: ${e.message.split('\n')[0]}`)
  }
  if (fails.length) await shot(`fail-${name}`).catch(() => {})
  results.push({ name, fails })
  console.log(`${fails.length ? 'FAIL' : 'ok  '} ${name}`)
  for (const f of fails) console.log(`       ${f}`)
}

await run('drop-opens-beside', async ({ eq, ok }) => {
  await row('Multi').click()
  eq(await settled('[Multi]'), '[Multi]', 'one chapter')
  eq(await page.locator('.editor__pane-head').count(), 0, 'headers with one chapter')
  const seen = await drag(row('Target'), page.locator('.editor__pane'), 0.8, async () => {
    await shot('drop')
    return page.locator('.editor__drop--after').count()
  })
  eq(seen, 1, 'the right half is marked')
  eq(await settled('Multi [Target]'), 'Multi [Target]', 'dropped on the right')
  eq(await page.locator('.editor__drop').count(), 0, 'marks after the drop')
  await drag(row('FindDoc'), paneOf('Multi'), 0.2)
  eq(await settled('[FindDoc] Multi Target'), '[FindDoc] Multi Target', 'dropped on the left')
  await shot('three')
  // No room for a fourth: it takes the pane.
  await drag(row('AiDoc'), paneOf('Multi'), 0.2)
  eq(await settled('FindDoc [AiDoc] Target'), 'FindDoc [AiDoc] Target', 'the fourth')
  for (const [id, text] of [['multi', 'Первый абзац.'], ['findDoc', 'кот и'], ['aiDoc', 'Мама мыла'], ['target', 'Начало']]) {
    ok(fileText(id).startsWith(text), `${id} was changed by a drop`)
  }
})

await run('header-drag-moves', async ({ eq }) => {
  await drag(paneOf('Target').locator('.editor__pane-head'), paneOf('FindDoc'), 0.2)
  eq(await settled('[Target] FindDoc AiDoc'), '[Target] FindDoc AiDoc', 'moved to the front')
  // A folder of the tree or the chapter itself is not taken.
  await drag(paneOf('Target').locator('.editor__pane-head'), paneOf('Target'), 0.8)
  eq(await layout(), '[Target] FindDoc AiDoc', 'dropped on itself')
})

await run('edits-stay-apart', async ({ eq, ok }) => {
  await paneOf('Target').locator('.ProseMirror').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(' ONE')
  await paneOf('AiDoc').locator('.ProseMirror').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(' TWO')
  eq(await layout(), 'Target FindDoc [AiDoc]', 'the pane typed in is active')
  // The toolbar acts on it.
  await page.keyboard.press('Control+KeyA')
  await page.locator('.fmt__group[data-group="marks"] .fmt__btn').first().click()
  eq(await paneOf('AiDoc').locator('.ProseMirror strong').count(), 1, 'bold in the active chapter')
  eq(await paneOf('Target').locator('.ProseMirror strong').count(), 0, 'bold in the other one')
  await wait(2500)
  ok(fileText('target').endsWith('конец. ONE'), `target: ${fileText('target')}`)
  ok(fileText('aiDoc').endsWith('спал. TWO'), `aiDoc: ${fileText('aiDoc')}`)
  eq(fileText('findDoc'), 'кот и Кот и КОТ.ещё кот', 'the untouched chapter')
})

await run('tree-click-goes-to-the-open-chapter', async ({ eq }) => {
  await row('Target').click()
  eq(await settled('[Target] FindDoc AiDoc'), '[Target] FindDoc AiDoc', 'an open one')
  await row('Multi').click()
  eq(await settled('[Multi] FindDoc AiDoc'), '[Multi] FindDoc AiDoc', 'another one takes the active pane')
})

await run('close', async ({ eq, ok }) => {
  // Typed, closed and opened elsewhere before the autosave.
  await paneOf('AiDoc').locator('.ProseMirror').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(' LAST')
  await page.keyboard.press('Control+KeyW')
  eq(await settled('Multi [FindDoc]'), 'Multi [FindDoc]', 'Ctrl+W')
  await row('AiDoc').click()
  eq(await settled('Multi [AiDoc]'), 'Multi [AiDoc]', 'opened again')
  ok((await paneOf('AiDoc').locator('.ProseMirror').textContent()).endsWith('TWO LAST'), 'the last edits are shown')
  // The other one's cross leaves the active chapter.
  await paneOf('Multi').locator('.editor__pane-close').click()
  eq(await settled('[AiDoc]'), '[AiDoc]', 'the cross')
  await page.keyboard.press('Control+KeyW')
  eq(await layout(), '[AiDoc]', 'the last one stays')
  // From the menu of the tree, then with the middle button.
  await row('Multi').click({ button: 'right' })
  await page.locator('.ctx__item', { hasText: /^Open side by side$/ }).click()
  eq(await settled('AiDoc [Multi]'), 'AiDoc [Multi]', 'from the menu')
  await paneOf('Multi').locator('.editor__pane-head').click({ button: 'middle' })
  eq(await settled('[AiDoc]'), '[AiDoc]', 'middle click')
  ok(fileText('aiDoc').endsWith('TWO LAST'), 'the last edits are on the disk')
})

await run('zoom', async ({ eq, ok }) => {
  await row('Long').click()
  await settled('[Long]')
  await drag(row('Multi'), paneOf('Long'), 0.9)
  await settled('Long [Multi]')
  const scroll = paneOf('Long').locator('.editor__scroll')
  await scroll.evaluate((el) => (el.scrollTop = 6000))
  await wait(100)
  const box = await scroll.boundingBox()
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const lineAt = () =>
    page.evaluate(({ x, y }) => parseInt(document.elementFromPoint(x, y).closest('p')?.textContent.slice(6) ?? '-1', 10), at)
  await page.mouse.move(at.x, at.y)
  const before = await lineAt()
  const size = () => paneOf('Long').locator('.ProseMirror p').first().evaluate((p) => parseFloat(getComputedStyle(p).fontSize))
  eq(await size(), 18, 'font at 100%')
  await page.keyboard.down('Control')
  for (let i = 0; i < 5; i++) {
    await page.mouse.wheel(0, -100)
    await wait(40)
  }
  await page.keyboard.up('Control')
  await wait(150)
  eq(await zoomOf('Long'), '150%', 'five notches up')
  eq(await zoomOf('Multi'), '100%', 'the other chapter')
  eq(await size(), 27, 'font at 150%')
  ok(Math.abs((await lineAt()) - before) <= 1, `the line under the pointer: ${before} → ${await lineAt()}`)
  await shot('zoomed')
  await page.keyboard.down('Control')
  for (let i = 0; i < 9; i++) {
    await page.mouse.wheel(0, 100)
    await wait(40)
  }
  await page.keyboard.up('Control')
  await wait(150)
  eq(await zoomOf('Long'), '60%', 'nine notches down')
  ok(Math.abs((await lineAt()) - before) <= 1, `the line under the pointer, down: ${before} → ${await lineAt()}`)
  await page.mouse.wheel(0, 100)
  await wait(100)
  eq(await zoomOf('Long'), '60%', 'the wheel alone scrolls')
  // The keys, for the active chapter.
  await paneOf('Multi').locator('.ProseMirror').click()
  await page.keyboard.press('Control+Equal')
  await page.keyboard.press('Control+Equal')
  await page.keyboard.press('Control+Minus')
  eq(await zoomOf('Multi'), '110%', 'the keys')
  await page.keyboard.press('Control+Digit0')
  eq(await zoomOf('Multi'), '100%', 'Ctrl+0')
  ok(fileText('multi') === 'Первый абзац.Второй абзац.Третий абзац.', 'the keys typed nothing')
})

await run('zoom-pictures', async ({ eq }) => {
  await row('E1').click()
  await settled('Long [E1]')
  // Pasted, 100 by 50: kept at its own size until it is resized by hand.
  await paneOf('E1').locator('.ProseMirror').evaluate(async (pm) => {
    const c = document.createElement('canvas')
    c.width = 100
    c.height = 50
    const blob = await new Promise((r) => c.toBlob(r))
    const data = new DataTransfer()
    data.items.add(new File([blob], 'a.png', { type: 'image/png' }))
    pm.focus()
    pm.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  const img = paneOf('E1').locator('.img-block img')
  await img.waitFor()
  await wait(300)
  const size = async () => {
    const b = await img.boundingBox()
    return `${Math.round(b.width)}x${Math.round(b.height)}`
  }
  eq(await size(), '100x50', 'at 100%')
  for (let i = 0; i < 5; i++) await page.keyboard.press('Control+Equal')
  await wait(100)
  eq(await size(), '150x75', 'at 150%')
  await page.keyboard.press('Control+Digit0')
  await row('Multi').click()
  await settled('Long [Multi]')
})

await run('divider-and-restart', async ({ eq, ok }) => {
  const width = async (t) => (await paneOf(t).boundingBox()).width
  const a = await width('Long')
  const grip = await paneOf('Multi').locator('.editor__pane-divider').boundingBox()
  await page.mouse.move(grip.x, grip.y + 300)
  await page.mouse.down()
  await page.mouse.move(grip.x - 80, grip.y + 300, { steps: 6 })
  await page.mouse.up()
  const b = await width('Long')
  ok(Math.abs(a - 80 - b) < 3, `the divider: ${a} → ${b}`)
  await wait(1500)
  await page.reload()
  await page.waitForSelector('.tree__label')
  eq(await settled('Long [Multi]'), 'Long [Multi]', 'after a restart')
  eq(await zoomOf('Long'), '60%', 'zoom after a restart')
  ok(Math.abs((await width('Long')) - b) < 3, 'width after a restart')
  // The canvas and back.
  await page.locator('.center-tabs__tab').nth(1).click()
  await page.waitForSelector('.canvas__bar')
  await page.locator('.center-tabs__tab').nth(0).click()
  eq(await settled('Long [Multi]'), 'Long [Multi]', 'back from the canvas')
  eq(await zoomOf('Long'), '60%', 'zoom back from the canvas')
})

await run('page-view-zoom', async ({ eq, ok }) => {
  // Through the command palette.
  await page.keyboard.press('Control+KeyP')
  await page.fill('.palette__input', 'page breaks')
  await wait(150)
  await page.keyboard.press('Enter')
  await wait(500)
  await paneOf('Long').locator('.editor__scroll').evaluate((el) => (el.scrollTop = 2000))
  /**
   * Every gap reaches over its own sheet, and the sheets are A4: up to half a
   * line more, as a page is measured from the letters of its first line.
   */
  const sheets = (title) =>
    paneOf(title).locator('.editor__page').evaluate((sheet) => {
      const r = sheet.getBoundingClientRect()
      const line = parseFloat(getComputedStyle(sheet).lineHeight)
      const gaps = [...sheet.querySelectorAll('.pb-gap')].map((g) => g.getBoundingClientRect())
      const off = gaps.filter((g) => Math.abs(g.left - (r.left - 32)) > 1.5 || Math.abs(g.right - (r.right + 32)) > 1.5)
      const extra = gaps.slice(1).map((g, i) => g.top - gaps[i].bottom - (r.width * 297) / 210)
      return { n: gaps.length, off: off.length, bad: extra.filter((px) => px < -1.5 || px > line / 2).length }
    })
  let s = await sheets('Long')
  ok(s.n > 3 && s.off === 0 && s.bad === 0, `at 60%: ${JSON.stringify(s)}`)
  const box = await paneOf('Long').locator('.editor__scroll').boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + 300)
  await page.keyboard.down('Control')
  const t0 = Date.now()
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -100)
  await page.keyboard.up('Control')
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const ms = Date.now() - t0
  await wait(300)
  eq(await zoomOf('Long'), '120%', 'zoomed in')
  s = await sheets('Long')
  ok(s.n > 3 && s.off === 0 && s.bad === 0, `at 120%: ${JSON.stringify(s)}`)
  console.log(`       six zoom steps of 400 paragraphs with pages: ${ms} ms`)
  await shot('pages')
})

await run('trash', async ({ eq, ok }) => {
  const bottom = () =>
    page.evaluate(() => {
      const t = document.querySelector('.trash').getBoundingClientRect()
      const p = t && document.querySelector('.trash').closest('.panel').getBoundingClientRect()
      return Math.round(p.bottom - t.bottom)
    })
  await page.locator('.dock__tab', { hasText: 'Search' }).click()
  eq(await page.locator('.panel--left .trash').count(), 1, 'the trash under the search')
  eq(await bottom(), 0, 'px below the trash')
  await page.locator('.dock__tab', { hasText: 'Contents' }).click()
  // A chapter put there closes its pane.
  await row('Multi').click({ button: 'right' })
  await page.locator('.ctx__item--danger').click()
  await page.locator('.modal__btn--primary').click()
  eq(await settled('[Long]'), '[Long]', 'the pane of a trashed chapter')
  const wide = await page.evaluate(() => document.querySelector('.editor').offsetWidth - document.querySelector('.editor__pane').offsetWidth)
  eq(wide, 0, 'px beside the only pane')
  await page.locator('.trash__header').click()
  eq(await page.locator('.trash__item').count(), 1, 'items in the trash')
  eq(await bottom(), 0, 'px below the open trash')
  await shot('trash')
  await page.locator('.trash__item').hover()
  await page.locator('.trash__act').first().click()
  await wait(200)
  eq(await row('Multi').count(), 1, 'restored')
  ok(fileText('multi').startsWith('Первый'), 'with its text')
})

await run('whats-new', async ({ eq, ok }) => {
  const dialog = page.locator('.whats-new')
  eq(await dialog.count(), 0, 'dialogs on a first start')
  // An update is ready: what main sends, with the notes it read.
  const line = (s) => ({ added: [s] })
  const notes = ['1.0.99', '1.0.98'].map((version) => ({ version, en: line(`New ${version}`), uk: line('у'), ru: line('р') }))
  await app.evaluate(({ BrowserWindow }, notes) => {
    BrowserWindow.getAllWindows()[0].webContents.send('update:status', { state: 'downloaded', version: '1.0.99', notes })
  }, notes)
  await dialog.waitFor()
  await shot('update-ready')
  eq(await dialog.locator('.modal__title').textContent(), 'Version 1.0.99 is ready', 'title')
  eq(await dialog.locator('li').allTextContents().then((l) => l.join()), 'New 1.0.99,New 1.0.98', 'lines')
  eq(await dialog.locator('.modal__btn').allTextContents().then((l) => l.join()), 'Later,Restart now', 'buttons')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  // The new version tells once, and all that came since the last one seen.
  await app.evaluate(({ app }) => (app.getVersion = () => '1.0.42'))
  await page.evaluate(() => localStorage.setItem('book-editor.seenVersion', '1.0.41'))
  await page.reload()
  await dialog.waitFor()
  await wait(200)
  await shot('updated')
  eq(await dialog.locator('.modal__title').textContent(), 'What’s new in 1.0.42', 'title after the update')
  ok((await dialog.locator('li').count()) >= 4, 'its lines')
  await dialog.locator('.modal__btn--primary').click()
  await page.reload()
  await page.waitForSelector('.tree__label')
  await wait(500)
  eq(await dialog.count(), 0, 'dialogs on the next start')
})

await run('no-errors', async ({ eq }) => eq(errors.join('; '), '', 'page errors'))

await app.close()
const failed = results.filter((r) => r.fails.length)
console.log(`\n${results.length - failed.length}/${results.length} passed. Screenshots: ${WORK}`)
process.exit(failed.length ? 1 : 0)
