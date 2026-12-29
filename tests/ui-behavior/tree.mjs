// Behavior checks of the project tree of a long book: dragging one row or
// several, scrolling under a drag, folders opening under it, "Move to…".
// Usage: node tests/ui-behavior/tree.mjs [case-regex]   (after npm run build)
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
const WORK = path.join(os.tmpdir(), 'leditor-tree-behavior')
const PROJECT = path.join(WORK, 'tree.bookproj')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
fs.rmSync(WORK, { recursive: true, force: true })
fs.mkdirSync(WORK, { recursive: true })

buildProject(PROJECT)
const manifestPath = path.join(PROJECT, 'project.json')
const FOLDERS = 12
const start = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
start.tree = Array.from({ length: FOLDERS }, (_, f) => ({
  id: `f${f}`,
  type: 'folder',
  title: `Part ${f}`,
  children: Array.from({ length: 6 }, (_, c) => ({ id: `f${f}c${c}`, type: 'document', title: `Ch ${f}.${c}`, children: [] }))
}))
const EMPTY = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] })
for (const f of start.tree) for (const c of f.children) fs.writeFileSync(path.join(PROJECT, 'content', `${c.id}.json`), EMPTY)
fs.writeFileSync(manifestPath, JSON.stringify(start))
const launcher = writeLauncher(path.join(WORK, 'launcher.js'), path.join(WORK, 'udata'))

const app = await electron.launch({ executablePath: ELECTRON, args: [launcher, PROJECT], timeout: 60_000 })
const page = await app.firstWindow()
const problems = []
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
page.setDefaultTimeout(4000)
await page.setViewportSize({ width: 1280, height: 800 }).catch(() => {})
await page.waitForSelector('.tree__label', { timeout: 30_000 })
await wait(500)

const results = []
async function run(name, fn) {
  if (ONLY && !ONLY.test(name)) return
  const fails = []
  problems.length = 0
  const eq = (got, want, what) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`)
  }
  const ok = (v, what) => v || fails.push(what)
  try {
    await fn({ eq, ok })
  } catch (e) {
    fails.push(`error: ${e.message.split('\n').slice(0, 3).join(' ')}`)
    await page.screenshot({ path: path.join(WORK, `fail-${name}.png`) }).catch(() => {})
  }
  await page.mouse.up().catch(() => {})
  fails.push(...problems)
  results.push(fails)
  console.log(`${fails.length ? 'FAIL' : 'ok  '} ${name}`)
  for (const f of fails) console.log(`       ${f}`)
}

const body = page.locator('.tree__body')
const row = (title) => page.locator('.tree__row', { has: page.locator('.tree__label', { hasText: new RegExp(`^${title.replace('.', '\\.')}$`) }) })
const top = () => body.evaluate((el) => el.scrollTop)
const scrollTo = async (y) => {
  await body.evaluate((el, v) => (el.scrollTop = v), y)
  await wait(100)
}
const pick = (title, ...modifiers) => row(title).click({ modifiers })
const middle = async (title, dy = 0.5) => {
  const b = await row(title).boundingBox()
  return [b.x + 60, b.y + b.height * dy]
}
const inFolder = async (i) => {
  await wait(300)
  return JSON.parse(fs.readFileSync(manifestPath, 'utf8')).tree.find((n) => n.id === `f${i}`)?.children.map((n) => n.id)
}
const take = async (title) => {
  await page.mouse.move(...(await middle(title)))
  await page.mouse.down()
  const [x, y] = await middle(title)
  await page.mouse.move(x + 6, y + 6, { steps: 3 })
}

await run('scroll-under-drag', async ({ ok }) => {
  await scrollTo(0)
  const b = await body.boundingBox()
  await take('Part 1')
  await page.mouse.move(b.x + 80, b.y + b.height / 2, { steps: 4 })
  await wait(500)
  ok((await top()) === 0, 'in the middle nothing scrolls')
  // The mouse of the test tells of a drag only when it moves.
  const rest = async (y, ms) => {
    for (let t = 0; t < ms; t += 40) {
      await page.mouse.move(b.x + 80 + (t % 80 ? 1 : 0), y)
      await wait(40)
    }
  }
  await rest(b.y + b.height - 6, 900)
  const down = await top()
  ok(down > 200, `scrolled down by ${down}`)
  // Past the edge, over the header of the panel.
  await rest(b.y - 12, 500)
  const up = await top()
  ok(up < down - 150, `scrolled back up from ${down} to ${up}`)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await wait(300)
  const still = await top()
  await wait(300)
  ok((await top()) === still, 'nothing scrolls after the drag')
})

await run('keyboard', async ({ eq }) => {
  await scrollTo(0)
  await pick('Part 0')
  const chosen = () => page.locator('[role="treeitem"][aria-selected="true"]').evaluateAll((l) => l.map((e) => e.getAttribute('aria-label')))
  const press = async (...keys) => {
    for (const k of keys) await page.keyboard.press(k)
    await wait(100)
    return chosen()
  }
  eq(await press('ArrowDown', 'ArrowDown'), ['Ch 0.1'], 'down')
  eq(await press('ArrowLeft'), ['Part 0'], 'left: to the folder')
  eq(await press('ArrowLeft', 'ArrowDown'), ['Part 1'], 'the folder is closed')
  eq(await press('ArrowUp', 'ArrowRight', 'ArrowRight'), ['Ch 0.0'], 'opened and entered')
  eq(await press('Shift+ArrowDown', 'Shift+ArrowDown'), ['Ch 0.0', 'Ch 0.1', 'Ch 0.2'], 'with Shift')
  eq(await press('ArrowDown', 'Enter'), ['Ch 0.3'], 'one again')
  eq(await page.locator('.editor__doc-title').first().textContent(), 'Ch 0.3', 'opened by Enter')
  eq(await press('End'), ['Ch 11.5'], 'the end')
  await press('Home')
})

await run('one', async ({ eq }) => {
  await scrollTo(0)
  await pick('Ch 0.0')
  await row('Ch 0.0').dragTo(row('Ch 0.2'), { targetPosition: { x: 60, y: 24 } })
  eq(await inFolder(0), ['f0c1', 'f0c2', 'f0c0', 'f0c3', 'f0c4', 'f0c5'], 'moved within its folder')
})

await run('several', async ({ eq, ok }) => {
  await pick('Ch 0.4')
  await pick('Ch 0.1', 'Control')
  await pick('Ch 1.3', 'Control')
  await take('Ch 0.4')
  await page.mouse.move(...(await middle('Part 2')), { steps: 6 })
  await page.mouse.move(...(await middle('Part 2')))
  ok((await page.locator('.tree__row.is-dragging').count()) === 3, 'all of them are shown as dragged')
  ok((await page.locator('.tree__row.is-drop-inside').count()) === 1, 'the folder is marked')
  await page.mouse.up()
  eq(await inFolder(0), ['f0c2', 'f0c0', 'f0c3', 'f0c5'], 'left')
  eq((await inFolder(2)).slice(-3), ['f0c1', 'f0c4', 'f1c3'], 'came, in the order of the tree')
  eq(await page.locator('.tree__row.is-selected').count(), 3, 'still selected')
})

await run('not-into-itself', async ({ eq, ok }) => {
  await scrollTo(0)
  await pick('Part 0')
  await pick('Part 1', 'Control')
  await take('Part 0')
  await page.mouse.move(...(await middle('Ch 1.0')), { steps: 5 })
  await page.mouse.move(...(await middle('Ch 1.0', 0.6)))
  ok((await page.locator('[class*=is-drop-]').count()) === 0, 'no mark inside of what is dragged')
  await page.mouse.up()
  eq(await inFolder(1), ['f1c0', 'f1c1', 'f1c2', 'f1c4', 'f1c5'], 'the folder is as it was')
})

await run('closed-folder-opens', async ({ eq, ok }) => {
  await scrollTo(0)
  await row('Part 1').locator('.tree__twisty').click()
  ok((await row('Ch 1.0').count()) === 0, 'closed')
  await take('Ch 0.2')
  const [x, y] = await middle('Part 1')
  await page.mouse.move(x, y, { steps: 5 })
  await page.mouse.move(x + 1, y)
  await wait(800)
  ok((await row('Ch 1.0').count()) === 1, 'opened under the drag')
  await page.mouse.move(...(await middle('Ch 1.0', 0.8)), { steps: 5 })
  await page.mouse.move(...(await middle('Ch 1.0', 0.85)))
  await page.mouse.up()
  eq((await inFolder(1)).slice(0, 2), ['f1c0', 'f0c2'], 'dropped in it')
})

await run('move-to', async ({ eq, ok }) => {
  await scrollTo(0)
  await pick('Ch 0.0')
  await pick('Ch 0.5', 'Shift')
  await row('Ch 0.3').click({ button: 'right' })
  await page.locator('.ctx__item', { hasText: '(3)…' }).first().click()
  await page.waitForSelector('.tree-move__list')
  await page.screenshot({ path: path.join(WORK, 'move-dialog.png') })
  ok((await page.locator('.tree-move__name', { hasText: /^Part 0$/ }).count()) === 0, 'the folder they are in is not offered')
  await page.keyboard.press('Enter')
  eq(await page.locator('.modal').count(), 1, 'Enter with nothing chosen moves nothing')
  await page.keyboard.type('part 11')
  eq(await page.locator('.tree-move__row').count(), 1, 'found')
  await page.keyboard.press('Enter')
  eq((await inFolder(11)).slice(-3), ['f0c0', 'f0c3', 'f0c5'], 'moved to a folder far below')
  eq(await inFolder(0), [], 'and left the first one')
  ok((await page.locator('.modal').count()) === 0, 'the dialog is closed')
})

await run('to-canvas', async ({ eq }) => {
  await pick('Ch 1.1')
  await page.locator('.center-tabs__tab').last().click()
  await page.waitForSelector('.canvas__stage[data-ready]')
  await wait(500)
  await pick('Ch 1.0', 'Control')
  await pick('Ch 1.1', 'Control')
  await pick('Ch 1.4', 'Control')
  const n = await page.locator('.tree__row.is-selected').count()
  await row('Ch 1.4').dragTo(page.locator('.canvas__stage'), { targetPosition: { x: 400, y: 300 } })
  await wait(300)
  eq(await page.locator('.canvas__stage .cv-card').count(), n, 'all of the selected chapters are on the canvas')
  await page.screenshot({ path: path.join(WORK, 'to-canvas.png') })
})

await app.close()
const failed = results.filter((f) => f.length)
console.log(`\n${results.length - failed.length}/${results.length} passed. Pictures: ${WORK}`)
process.exit(failed.length ? 1 : 0)
