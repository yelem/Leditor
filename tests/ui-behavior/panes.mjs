// Chapters side by side in the editor, their zoom, and the trash at the bottom
// of the left side. See README.md.
// Usage: node tests/ui-behavior/panes.mjs [case-regex]   (after npm run build)
import { _electron as electron } from 'playwright-core'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { createRequire } from 'node:module'
import { buildProject } from '../editor-e2e/fixture.mjs'
import { writeLauncher } from '../launch.mjs'

const REPO = path.resolve(import.meta.dirname, '../..')
const ELECTRON = createRequire(path.join(REPO, 'package.json'))('electron')
const ONLY = process.argv[2] ? new RegExp(process.argv[2]) : null
const WORK = path.join(os.tmpdir(), 'leditor-ui-panes')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

fs.rmSync(WORK, { recursive: true, force: true })
fs.mkdirSync(WORK, { recursive: true })
const project = path.join(WORK, 'panes.bookproj')
buildProject(project)
const launcher = writeLauncher(path.join(WORK, 'launcher.js'), path.join(WORK, 'udata'))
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

const menuItem = (text) => page.locator('.ctx__item', { hasText: text })
const nodes = () => JSON.parse(fs.readFileSync(path.join(project, 'project.json'), 'utf8')).tree
const titled = (title) => nodes().filter((n) => n.title === title).length

await run('title-in-place', async ({ eq, ok }) => {
  await row('Multi').click()
  await settled(await layout())
  const title = paneOf('Multi').locator('.editor__doc-title')
  await paneOf('Multi').locator('.ProseMirror').click()
  await page.keyboard.press('Control+KeyA')
  const selected = await page.evaluate(() => getSelection().toString())
  ok(selected.startsWith('Первый') && !selected.includes('Multi'), `Ctrl+A in the text: ${selected}`)
  const active = page.locator('.editor__pane.is-active')
  await title.click()
  await page.keyboard.press('Control+KeyA')
  eq(await page.evaluate(() => getSelection().toString()), 'Multi', 'Ctrl+A in the name')
  await page.keyboard.type('Renamed')
  await shot('title-edit')
  await page.keyboard.press('Enter')
  await wait(300)
  eq([titled('Renamed'), titled('Multi')].join(), '1,0', 'in the project')
  eq(await row('Renamed').count(), 1, 'in the tree')
  ok(await active.locator('.ProseMirror').evaluate((e) => e === document.activeElement), 'Enter goes on to the text')
  await active.locator('.editor__doc-title').click()
  await page.keyboard.press('Control+KeyA')
  await page.keyboard.press('Delete')
  await page.keyboard.press('Enter')
  await wait(200)
  eq(await active.locator('.editor__doc-title').textContent(), 'Renamed', 'an empty name is not taken')
  await active.locator('.editor__doc-title').click()
  await page.keyboard.type('x')
  await page.keyboard.press('Escape')
  await wait(200)
  eq(await active.locator('.editor__doc-title').textContent(), 'Renamed', 'Escape')
  // Left by the tree without Enter: saved, and to the right chapter.
  await active.locator('.editor__doc-title').click()
  await page.keyboard.press('Control+KeyA')
  await page.keyboard.type('Multi')
  await row('AiDoc').click()
  await wait(400)
  eq([titled('Multi'), titled('Renamed'), titled('AiDoc')].join(), '1,0,1', 'left by a click elsewhere')
  ok(fileText('multi').startsWith('Первый'), 'the text is not touched')
  await shot('title')
})

await run('tree-menu-on-empty-place', async ({ eq }) => {
  const before = nodes().length
  // Below the rows there may be no room on a small screen: the end of the list has some.
  const body = page.locator('.tree__body')
  await body.evaluate((el) => (el.scrollTop = el.scrollHeight))
  const b = await body.boundingBox()
  await page.mouse.click(b.x + b.width / 2, b.y + b.height - 12, { button: 'right' })
  eq(await page.locator('.ctx__item').count(), 2, 'a document or a folder')
  await shot('tree-menu')
  await menuItem(/^New folder$/).click()
  await wait(300)
  await page.keyboard.type('At the end')
  await page.keyboard.press('Enter')
  await wait(300)
  eq(nodes().length, before + 1, 'made')
  eq(nodes().at(-1).title, 'At the end', 'at the end')
})

await run('picked-chapters', async ({ eq, ok }) => {
  await row('Multi').click()
  await row('Target').click({ modifiers: ['Control'] })
  await row('AiDoc').click({ modifiers: ['Control'] })
  await row('Target').click({ button: 'right' })
  await shot('picked-menu')
  await menuItem(/^Combined view \(3\)$/).click()
  await page.waitForSelector('.combined__chapter')
  const order = nodes().map((n) => n.title).filter((t) => ['Multi', 'Target', 'AiDoc'].includes(t))
  eq((await page.locator('.combined .editor__doc-title').allTextContents()).join(), order.join(), 'only they, as in the tree')
  const scroll = page.locator('.combined__scroll')
  const s = await scroll.boundingBox()
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2)
  await page.keyboard.down('Control')
  for (let i = 0; i < 5; i++) {
    await page.mouse.wheel(0, -100)
    await wait(40)
  }
  await page.keyboard.up('Control')
  const zoom = page.locator('.combined .editor__status-zoom')
  eq(await zoom.textContent(), '150%', 'the wheel')
  eq(await page.locator('.combined .editor__prose p').first().evaluate((p) => getComputedStyle(p).fontSize), '27px', 'font')
  await shot('combined')
  await page.keyboard.press('Control+Digit0')
  eq(await zoom.textContent(), '100%', 'Ctrl+0')
  // The map: the frame follows the text, a press and a drag move the text.
  const map = await page.locator('.text-map').boundingBox()
  const frame = () => page.locator('.text-map__frame').boundingBox()
  const top = () => scroll.evaluate((el) => el.scrollTop)
  await scroll.evaluate((el) => {
    el.querySelector('.combined__page').style.paddingBottom = '9000px'
    el.scrollTop = 0
  })
  await wait(200)
  await page.waitForSelector('.text-map__frame:visible')
  const inked = await page.locator('.text-map__canvas').evaluate((c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    return d.some((v, i) => i % 4 === 3 && v > 0)
  })
  ok(inked, 'the text is drawn in the map')
  const f0 = await frame()
  ok(Math.abs(f0.y - map.y) < 1, 'the frame is at the top')
  await page.mouse.click(map.x + 50, map.y + map.height * 0.6)
  await wait(150)
  ok((await top()) > 2000, `a press in the map: ${await top()}`)
  const f1 = await frame()
  await page.mouse.move(map.x + 50, f1.y + f1.height / 2)
  await page.mouse.down()
  await page.mouse.move(map.x + 50, map.y - 300, { steps: 4 })
  await page.mouse.up()
  eq(await top(), 0, 'pulled to the top')
  await page.mouse.move(map.x + 50, map.y + 12)
  await wait(100)
  eq(await page.locator('.text-map__tip').textContent(), order[0], 'the chapter under the pointer')
  await shot('map')
  await page.locator('.combined__map-btn').click()
  eq(await page.locator('.text-map').count(), 0, 'switched off')
  await page.locator('.combined__map-btn').click()
  await page.locator('.combined__close').click()
  // Their statistics.
  await row('Target').click({ button: 'right' })
  await menuItem(/^Statistics \(3\)$/).click()
  await page.waitForSelector('.stats__body')
  eq(await page.locator('.stats__table--docs tbody tr').count(), 3, 'chapters in the statistics')
  const sum = (await page.locator('.stats__table--docs tbody tr td:nth-child(3)').allTextContents()).reduce((n, x) => n + Number(x), 0)
  eq(Number(await page.locator('.stats__tile-value').first().textContent()), sum, 'words in all')
  ok(sum > 0, 'no words')
  await shot('stats')
  // In characters: the sum of their column.
  await page.locator('.stats__unit button').nth(1).click()
  const inChars = (await page.locator('.stats__table--docs tbody tr td:nth-child(2)').allTextContents()).reduce((n, x) => n + Number(x), 0)
  eq(Number(await page.locator('.stats__tile-value').first().textContent()), inChars, 'characters in all')
  await shot('stats-chars')
  await page.locator('.stats__unit button').first().click()
  await page.keyboard.press('Escape')
})

await run('find-in-picked-chapters', async ({ eq, ok }) => {
  await row('Multi').click()
  await row('Target').click({ modifiers: ['Control'] })
  await row('AiDoc').click({ modifiers: ['Control'] })
  await row('Target').click({ button: 'right' })
  await menuItem(/^Combined view \(3\)$/).click()
  await page.waitForSelector('.combined__chapter')
  const ids = ['multi', 'target', 'aiDoc']
  const texts = () => ids.map(fileText)
  const shown = async () => (await page.locator('.combined .editor__prose').allTextContents()).join('|')
  const before = texts()
  const rest = fileText('rich')
  const beforeShown = await shown()
  const count = page.locator('.combined .find__count')
  const marked = (name) => page.evaluate((n) => [...(CSS.highlights.get(n) ?? [])].map((r) => r.toString()).join(), name)
  await page.keyboard.press('Control+KeyF')
  await page.keyboard.type('абзац')
  await wait(350)
  eq(await count.textContent(), '1 of 3', 'found')
  eq(await marked('combined-find'), 'абзац,абзац,абзац', 'marked in the text')
  await page.keyboard.press('Enter')
  eq(await count.textContent(), '2 of 3', 'the next one')
  await shot('combined-find')
  const field = page.locator('.combined .find__input')
  await page.keyboard.press('Control+KeyH')
  await field.nth(1).fill('абзацик')
  const [one, all] = [page.locator('.combined .find__btn').nth(0), page.locator('.combined .find__btn').nth(1)]
  await one.click()
  await wait(350)
  eq(fileText('multi'), before[0].replace(/(абзац.*?)абзац/, '$1абзацик'), 'only the second one is replaced')
  eq(await count.textContent(), '3 of 3', 'on to the next, not to the same place')
  // In several chapters at once.
  const total = before.join('|').toLowerCase().split('о').length - 1
  await field.first().fill('о')
  await wait(350)
  ok((await count.textContent()).endsWith(` of ${total}`), `${await count.textContent()}, expected ${total}`)
  await field.nth(1).fill('0')
  await all.click()
  // A copy of the book is made first.
  for (let i = 0; i < 50 && /о/i.test(texts().join('')); i++) await wait(100)
  await wait(400)
  ok(!/о/i.test(texts().join('')), `left: ${texts().join('|')}`)
  ok(!/о/i.test(await shown()), 'and on the page')
  eq(fileText('rich'), rest, 'other chapters are not touched')
  await shot('combined-replaced')
  await page.locator('.find__done .find__btn').click()
  await wait(400)
  await page.locator('.combined__crumb').click()
  await page.keyboard.press('Control+KeyZ')
  await wait(400)
  eq(texts().join('|'), before.join('|'), 'both undone in the files')
  eq(await shown(), beforeShown, 'and on the page')
  eq(await page.locator('.find__done').count(), 0, 'nothing more to undo')
  // Whole words, and Ctrl+F from the text back to the field.
  await field.first().fill('абза')
  await page.locator('.combined .find__word').click()
  await wait(350)
  eq(await page.locator('.find__none [role=status], .find__none[role=status]').textContent(), 'No matches', 'a part of a word')
  await page.locator('.combined .find__word').click()
  await page.locator('.combined__crumb').click()
  await page.keyboard.press('Control+KeyF')
  ok(await field.first().evaluate((el) => el === document.activeElement), 'back in the field')
  await field.first().fill('абзац.Второй')
  await wait(350)
  eq(await page.locator('.find__none [role=status], .find__none[role=status]').textContent(), 'No matches', 'not over the end of a paragraph')
  await page.keyboard.press('Escape')
  eq(await page.locator('.combined .find').count(), 0, 'closed')
  eq(await marked('combined-find'), '', 'no marks left')
  await page.locator('.combined__close').click()
})

await run('panel-zoom', async ({ eq, ok }) => {
  const label = page.locator('.tree__label').first()
  const height = async () => (await label.boundingBox()).height
  const before = await height()
  const width = (await page.locator('.panel--left').boundingBox()).width
  await label.hover()
  await page.keyboard.down('Control')
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(0, -100)
    await wait(40)
  }
  await page.keyboard.up('Control')
  await wait(150)
  eq(await page.locator('.dock__zoom').textContent(), '140%', 'shown in the header')
  ok(Math.abs((await height()) / before - 1.4) < 0.08, `the rows: ${before} → ${await height()}`)
  eq((await page.locator('.panel--left').boundingBox()).width, width, 'the panel keeps its width')
  const fits = await page.evaluate(() => {
    const [b, t] = ['.panel--left .dock__body', '.tree'].map((s) => document.querySelector(s).getBoundingClientRect())
    return Math.abs(b.height - t.height) < 1.5 && Math.abs(b.width - t.width) < 1.5
  })
  ok(fits, 'the contents fill the panel')
  // A menu opens at the pointer.
  const r = await row('Target').boundingBox()
  await page.mouse.click(r.x + 10, r.y + 8, { button: 'right' })
  const m = await page.locator('.ctx').boundingBox()
  ok(Math.abs(m.x - r.x - 10) < 2, `the menu: ${m.x}, the pointer: ${r.x + 10}`)
  await shot('panel-zoom')
  await page.keyboard.press('Escape')
  await page.reload()
  await page.waitForSelector('.tree__label')
  eq(await page.locator('.dock__zoom').textContent(), '140%', 'after a restart')
  await page.locator('.dock__zoom').click()
  eq(await page.locator('.dock__zoom').count(), 0, 'a click puts it back')
  // The other panels are looked at.
  for (const [tab, name] of [['Assistant', 'chat'], ['Notes', 'notes'], ['Search', 'search']]) {
    const t = page.locator('.dock__tab', { hasText: tab })
    await t.click()
    const body = page.locator('.dock__body', { has: page.locator({ chat: '.chat', notes: '.notes', search: '.psearch' }[name]) })
    await body.hover()
    await page.keyboard.down('Control')
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -100)
    await page.keyboard.up('Control')
    await wait(200)
    await shot(`panel-zoom-${name}`)
    await page.locator('.dock__zoom').first().click()
  }
  await page.locator('.dock__tab', { hasText: 'Contents' }).click()
})

// A tab is taken by the whole header, not only by the strip of the tabs.
await run('tab-to-the-header', async ({ eq }) => {
  const names = (side) => page.locator(`.panel--${side} .dock__tab`).allTextContents().then((l) => l.join())
  const tab = page.locator('.dock__tab', { hasText: 'Assistant' })
  const from = await tab.boundingBox()
  const head = await page.locator('.panel--right .dock__header').boundingBox()
  const go = async (x, y) => {
    await page.mouse.move(from.x + 20, from.y + 10)
    await page.mouse.down()
    await page.mouse.move(from.x + 30, from.y + 12, { steps: 3 })
    await page.mouse.move(x, y, { steps: 8 })
    await wait(100)
    await shot('tab-drag')
    await page.mouse.up()
    await wait(200)
  }
  eq(await names('right'), 'Assistant,Notes', 'at first')
  await go(head.x + head.width - 30, head.y + 3)
  eq(await names('right'), 'Notes,Assistant', 'the empty end of the header')
  await page.locator('.dock__tab', { hasText: 'Assistant' }).dragTo(page.locator('.dock__tab', { hasText: 'Notes' }), { targetPosition: { x: 3, y: 10 } })
  eq(await names('right'), 'Assistant,Notes', 'and back')
})

await run('reply-is-written-out', async ({ eq, ok }) => {
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('ai:chat')
    ipcMain.handle('ai:chat', (e, requestId) => {
      globalThis.__say = (event) => e.sender.send('ai:stream', { ...event, requestId })
      return new Promise((r) => (globalThis.__end = r))
    })
  })
  await page.evaluate(async () => {
    const s = await window.api.settings.get()
    const profile = { id: 'a', name: 'Fake', kind: 'openai', baseUrl: 'http://localhost:1/v1', model: 'm' }
    await window.api.settings.set({ ...s, ai: { ...s.ai, activeProfileId: 'a', profiles: [profile] } })
  })
  await page.reload()
  await page.waitForSelector('.chat__input')
  await wait(500)
  await page.fill('.chat__input', 'q')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.chat__dots')
  await shot('reply-waits')
  await wait(200)
  const say = (event) => app.evaluate((_e, event) => globalThis.__say(event), event)
  const reply = page.locator('.chat__msg--assistant').last()
  // One big piece: it comes word by word, formatted at once.
  const para = 'Some **bold words** and *more* of them in a long paragraph of the reply. '.repeat(6).trim()
  await say({ type: 'delta', text: `${para}\n\n- one\n- two\n\n${para}\n\n` })
  const seen = []
  let raw = false
  for (let i = 0; i < 25; i++) {
    const text = await reply.innerText()
    raw ||= text.includes('*')
    seen.push(text.length)
    if (i === 8) await shot('reply-goes')
    await wait(40)
  }
  ok(new Set(seen).size > 6, `it grows in steps: ${seen}`)
  ok(!raw, 'asterisks are seen')
  await wait(1500)
  const gap = () => page.locator('.chat__messages').evaluate((e) => Math.round(e.scrollHeight - e.clientHeight - e.scrollTop))
  for (let i = 0; i < 3; i++) await say({ type: 'delta', text: `${para}\n\n` })
  await wait(2500)
  ok((await gap()) <= 2, `the end is in view: ${await gap()} px below`)
  // Scrolled up to read: it is left alone.
  await page.locator('.chat__messages').hover()
  await page.mouse.wheel(0, -250)
  await wait(200)
  const top = await page.locator('.chat__messages').evaluate((e) => e.scrollTop)
  await say({ type: 'delta', text: `${para}\n\nThe end` })
  await say({ type: 'done' })
  await wait(1500)
  eq(await page.locator('.chat__messages').evaluate((e) => e.scrollTop), top, 'the place the reader is at')
  ok((await reply.innerText()).endsWith('The end'), 'all of it is there')
  eq(await reply.locator('.chat__word').count(), 0, 'words apart when it is done')
  eq(await reply.locator('li').count(), 2, 'the list')
  await shot('reply-done')
  await app.evaluate(() => globalThis.__end(''))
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
