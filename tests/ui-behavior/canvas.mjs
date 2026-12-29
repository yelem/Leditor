// Behavior checks of canvases and story cards in the running app: drawing,
// undo, erasing, moving, arrows, texts, going to a chapter and back, a
// restart, and the assistant's findings against a fake model. See README.md.
// Usage: node tests/ui-behavior/canvas.mjs [case-regex]   (after npm run build)
import { _electron as electron } from 'playwright-core'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { createRequire } from 'node:module'
import { buildProject } from '../editor-e2e/fixture.mjs'
import { writeLauncher } from '../launch.mjs'

const REPO = path.resolve(import.meta.dirname, '../..')
const require = createRequire(path.join(REPO, 'package.json'))
const ELECTRON = require('electron')
const ONLY = process.argv[2] ? new RegExp(process.argv[2]) : null
const WORK = path.join(os.tmpdir(), 'leditor-canvas-behavior')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
fs.rmSync(WORK, { recursive: true, force: true })
fs.mkdirSync(WORK, { recursive: true })
const PROJECT = path.join(WORK, 'canvas.bookproj')

// ------------------------------------------------------------- fake model --
/** Replies by what is asked; each takes the last user text and the system one. */
let reply = () => '{}'
const asked = []
const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', (d) => (body += d))
  req.on('end', async () => {
    const { messages = [], stream } = JSON.parse(body || '{}')
    const text = (r) => (typeof r?.content === 'string' ? r.content : (r?.content ?? []).map((c) => c.text ?? '').join(''))
    const system = text(messages.find((m) => m.role === 'system'))
    const user = text(messages[messages.length - 1])
    asked.push({ system, user })
    const content = await reply(system, user)
    if (stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`)
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`)
      res.end('data: [DONE]\n\n')
    } else {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] }))
    }
  })
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const MODEL = `http://127.0.0.1:${server.address().port}/v1`

// --------------------------------------------------------------- project --
const para = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
buildProject(PROJECT)
const manifestPath = path.join(PROJECT, 'project.json')
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
manifest.tree.push({
  id: 'w-book',
  type: 'folder',
  title: 'Book',
  children: [
    { id: 'w-one', type: 'document', title: 'One', children: [] },
    { id: 'w-two', type: 'document', title: 'Two', children: [] }
  ]
})
fs.writeFileSync(manifestPath, JSON.stringify(manifest))
const ONE = ['Анна вошла в комнату. Её зелёные глаза блестели от слёз.', 'Борис, её брат, молча стоял у окна и смотрел на снег.']
const TWO = ['Утром Анна открыла карие глаза и долго смотрела в потолок.']
fs.writeFileSync(path.join(PROJECT, 'content', 'w-one.json'), JSON.stringify({ type: 'doc', content: ONE.map(para) }))
fs.writeFileSync(path.join(PROJECT, 'content', 'w-two.json'), JSON.stringify({ type: 'doc', content: TWO.map(para) }))
const launcher = writeLauncher(path.join(WORK, 'launcher.js'), path.join(WORK, 'udata'))

let app
let page
const problems = []
async function launch() {
  app = await electron.launch({ executablePath: ELECTRON, args: [launcher, PROJECT], timeout: 60_000 })
  page = await app.firstWindow()
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text().slice(0, 300)}`))
  // A missing element fails its case soon.
  page.setDefaultTimeout(4000)
  await page.setViewportSize({ width: 1500, height: 900 }).catch(() => {})
  await page.waitForSelector('.dock__tab', { timeout: 15_000 })
  await wait(600)
}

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
  fails.push(...problems)
  await page.mouse.up().catch(() => {})
  results.push({ name, fails })
  console.log(`${fails.length ? 'FAIL' : 'ok  '} ${name}`)
  for (const f of fails) console.log(`       ${f}`)
}

// --------------------------------------------------------------- helpers --
const label = (title) => page.locator('.tree__label', { hasText: new RegExp(`^${title}$`) }).first()
const open = async (title) => {
  await label(title).click()
  await wait(250)
}
/** The two tabs of the middle column. */
const toText = async () => {
  await page.locator('.center-tabs__tab').first().click()
  await page.waitForSelector('.ProseMirror')
  await wait(200)
}
const toCanvas = async () => {
  await page.locator('.center-tabs__tab').last().click()
  await page.waitForSelector('.canvas__stage')
  await wait(400)
}
/** The assistant's window, with a task chosen (unless it shows a result). */
const aiTask = async (n) => {
  await page.locator('.canvas__bar > .cv-btn--text').first().click()
  await page.waitForSelector('.export')
  if (await page.locator('.collect__setup').count()) await page.locator('.collect__setup input[type=radio]').nth(n).check()
}
const openCards = async () => {
  await page.locator('.canvas__bar > .cv-btn--text').last().click()
  await page.waitForSelector('.cards-win__main')
  await wait(200)
}
const aiTaskPick = (n) => page.locator('.collect__setup input[type=radio]').nth(n).check()
/** Forget the result shown, for a new run. */
const again = async () => {
  await page.locator('.export__footer .btn').first().click()
  await page.waitForSelector('.collect__setup')
}
const stage = () => page.locator('.canvas__stage').boundingBox()
/** A point of the stage, from its top left corner. */
const at = async (x, y) => {
  const b = await stage()
  return [b.x + x, b.y + y]
}
const focusStage = () => page.evaluate(() => document.querySelector('.canvas__stage').focus())
const key = async (k) => {
  await page.keyboard.press(k)
  await wait(60)
}
const tool = async (k) => {
  await focusStage()
  await key(k)
}
const line = async (...points) => {
  const list = []
  for (const [x, y] of points) list.push(await at(x, y))
  await page.mouse.move(...list[0])
  await page.mouse.down()
  for (const p of list.slice(1)) await page.mouse.move(...p, { steps: 8 })
  await page.mouse.up()
  await wait(80)
}
const click = async (x, y, options) => {
  await page.mouse.click(...(await at(x, y)), options)
  await wait(80)
}
const canvasId = () =>
  JSON.stringify(JSON.parse(fs.readFileSync(manifestPath, 'utf8')).tree).match(/"id":"([^"]+)","type":"canvas"/)?.[1]
/** The items as saved. */
const items = async () => {
  await wait(1100)
  return JSON.parse(fs.readFileSync(path.join(PROJECT, 'canvases', `${canvasId()}.json`), 'utf8')).items
}
const count = async (type) => (await items()).filter((i) => i.type === type).length
const cards = async () => {
  await wait(800)
  return JSON.parse(fs.readFileSync(path.join(PROJECT, 'cards.json'), 'utf8')).cards
}
const clear = async () => {
  await focusStage()
  for (let i = 0; i < 3; i++) await key('Escape')
  await focusStage()
  await key('Control+KeyA')
  await key('Delete')
  await key('Shift+Digit0')
}

await launch()

await run('create', async ({ eq, ok }) => {
  await open('One')
  // Pressed twice: still one canvas is made.
  await page.locator('.center-tabs__tab').last().dblclick()
  await page.waitForSelector('.canvas__stage')
  await wait(600)
  ok(await page.locator('.canvas__stage').isVisible(), 'the canvas is not shown')
  ok(!(await page.locator('.ProseMirror').isVisible().catch(() => false)), 'the editor is still there')
  await focusStage()
  eq(await page.locator('.canvas__hint').count(), 1, 'hint of an empty canvas')
  // It belongs to the book, and is not among its chapters.
  const book = JSON.parse(fs.readFileSync(manifestPath, 'utf8')).tree.find((n) => n.id === 'w-book')
  eq(book.children.filter((n) => n.type === 'canvas').length, 1, 'canvases of the book')
  eq(await page.locator('.tree__label', { hasText: /^(Canvas|Холст|Полотно)/ }).count(), 0, 'canvases in the tree')
  const id = canvasId()
  await toText()
  eq(await page.locator('.editor__doc-title').textContent(), 'One', 'back to the text')
  await page.keyboard.press('Control+Shift+KeyM')
  await page.waitForSelector('.canvas__stage')
  await wait(300)
  eq([canvasId(), JSON.stringify(JSON.parse(fs.readFileSync(manifestPath, 'utf8')).tree).split('"type":"canvas"').length - 1], [id, 1], 'the same canvas again')
})

await run('draw-undo-redo', async ({ eq, ok }) => {
  await tool('KeyP')
  await line([300, 200], [500, 300], [600, 200])
  await line([300, 400], [600, 450])
  let list = await items()
  eq(list.map((i) => i.type), ['stroke', 'stroke'], 'two strokes')
  ok(list[0].simulate, 'a mouse has no pressure: it is simulated')
  ok(list[0].points.split(';').length > 5, `points of the stroke: ${list[0].points}`)
  await key('Control+KeyZ')
  eq(await count('stroke'), 1, 'after undo')
  await key('Control+Shift+KeyZ')
  eq(await count('stroke'), 2, 'after redo')
  await key('Control+KeyZ')
  await key('Control+KeyZ')
  eq((await items()).length, 0, 'everything undone')
  await key('Control+KeyY')
  await key('Control+KeyY')
  eq(await count('stroke'), 2, 'everything redone')
})

await run('pen-pressure', async ({ eq, ok }) => {
  await clear()
  await tool('KeyP')
  const [x, y] = await at(300, 300)
  await page.evaluate(
    ({ x, y }) => {
      const el = document.querySelector('.canvas__stage')
      // Synthetic pointers cannot be captured by the browser.
      let held = null
      el.setPointerCapture = (id) => (held = id)
      el.hasPointerCapture = (id) => held === id
      const fire = (type, i, pressure) =>
        el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 77, pointerType: 'pen', isPrimary: true, clientX: x + i * 12, clientY: y, pressure, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1 }))
      fire('pointerdown', 0, 0.1)
      for (let i = 1; i <= 20; i++) fire('pointermove', i, 0.1 + i * 0.04)
      fire('pointerup', 20, 0)
      delete el.setPointerCapture
      delete el.hasPointerCapture
    },
    { x, y }
  )
  const [s] = await items()
  ok(s && !s.simulate, 'the pressure of the pen is used')
  const p = s.points.split(';').map((q) => Number(q.split(',')[2]))
  ok(p[0] < 20 && p[p.length - 1] > 80, `pressure along the line: ${p[0]}..${p[p.length - 1]}`)
})

await run('eraser', async ({ eq, ok }) => {
  await clear()
  await tool('KeyP')
  await line([300, 300], [700, 300])
  await tool('KeyE')
  await line([500, 250], [500, 350])
  eq(await count('stroke'), 2, 'a line rubbed in the middle is in two parts')
  await focusStage()
  await key('Control+KeyZ')
  eq(await count('stroke'), 1, 'the rubbing undone in one step')
  await page.locator('.cv-segment button').nth(1).click()
  await line([500, 250], [500, 350])
  eq(await count('stroke'), 0, 'a whole line rubbed out')
  await page.locator('.cv-segment button').nth(0).click()
})

await run('eraser-arrow', async ({ eq }) => {
  for (const mode of [0, 1]) {
    await clear()
    await tool('KeyL')
    await line([300, 300], [700, 300])
    await tool('KeyR')
    await line([300, 400], [700, 550])
    eq((await items()).map((i) => i.type), ['link', 'shape'], 'an arrow and a shape')
    await key('Escape')
    await tool('KeyE')
    await page.locator('.cv-segment button').nth(mode).click()
    await line([500, 260], [500, 340])
    eq((await items()).map((i) => i.type), ['shape'], `the arrow is rubbed out, mode ${mode}`)
    await line([260, 480], [340, 480])
    eq((await items()).length, 0, `an empty shape by its outline, mode ${mode}`)
  }
  await page.locator('.cv-segment button').nth(0).click()
})

// A press is no area yet: neither from the last one's end nor from the origin.
await run('press-selects-nothing', async ({ eq }) => {
  await clear()
  await tool('KeyN')
  await click(450, 300)
  await key('Escape')
  await tool('KeyV')
  await click(700, 600)
  for (const [x, y] of [[250, 150], [700, 600], [650, 200]]) {
    await page.mouse.move(...(await at(x, y)))
    await page.mouse.down()
    await wait(60)
    const box = await page.locator('.canvas__marquee').boundingBox().catch(() => null)
    eq([Math.round(box?.width ?? 0) <= 2, await page.locator('.canvas__handle').count()], [true, 0], `pressed at ${x},${y}`)
    await page.mouse.up()
    await wait(60)
    eq(await page.locator('.canvas__handle').count(), 0, `let go at ${x},${y}: nothing is selected`)
  }
})

// The button may be let go where the program does not hear of it.
await run('lost-release', async ({ eq, ok }) => {
  await clear()
  await tool('KeyV')
  const swallow = () =>
    page.evaluate(() => {
      const stop = (e) => e.stopImmediatePropagation()
      for (const type of ['pointerup', 'lostpointercapture', 'pointercancel']) window.addEventListener(type, stop, true)
      window.__hear = () => ['pointerup', 'lostpointercapture', 'pointercancel'].forEach((type) => window.removeEventListener(type, stop, true))
    })
  await swallow()
  await page.mouse.move(...(await at(300, 200)))
  await page.mouse.down()
  await page.mouse.move(...(await at(600, 400)), { steps: 5 })
  eq(await page.locator('.canvas__marquee').count(), 1, 'a selection rectangle while dragging')
  await page.mouse.up()
  await page.evaluate(() => window.__hear())
  await page.mouse.move(...(await at(650, 420)), { steps: 3 })
  await wait(100)
  eq(await page.locator('.canvas__marquee').count(), 0, 'gone with the next move')
  // Nor does another tool wait for it.
  await swallow()
  await page.mouse.move(...(await at(300, 200)))
  await page.mouse.down()
  await page.mouse.move(...(await at(600, 400)), { steps: 5 })
  await page.mouse.up()
  await page.evaluate(() => window.__hear())
  await key('KeyP')
  eq(await page.locator('.canvas__marquee').count(), 0, 'gone with another tool')
  await line([300, 300], [600, 350])
  eq((await items()).map((i) => i.type), ['stroke'], 'and one can draw')
})

await run('select-move-resize', async ({ eq, ok }) => {
  await clear()
  await tool('KeyR')
  await line([300, 200], [460, 300])
  let [r] = await items()
  eq([r.type, Math.round(r.w), Math.round(r.h)], ['shape', 160, 100], 'a rectangle as drawn')
  // The tool stays for the next one; Escape gives it back, with the shape still selected.
  await key('Escape')
  eq(await page.locator('.canvas__handle').count(), 8, 'handles of a selected shape')
  // A selected shape is taken anywhere in its box.
  await line([350, 260], [430, 340])
  let [m] = await items()
  eq([Math.round(m.x - r.x), Math.round(m.y - r.y)], [80, 80], 'moved by')
  // The bottom right corner.
  await line([543, 383], [603, 423])
  let [s] = await items()
  ok(Math.abs(s.w - 220) <= 2 && Math.abs(s.h - 140) <= 2, `resized to ${s.w}x${s.h}, expected 220x140`)
  await key('ArrowRight')
  await key('Shift+ArrowDown')
  let [n] = await items()
  eq([Math.round(n.x - s.x), Math.round(n.y - s.y)], [1, 10], 'moved by the arrow keys')
  for (let i = 0; i < 4; i++) await key('Control+KeyZ')
  ;[n] = await items()
  eq([n.x, n.y, n.w], [r.x, r.y, r.w], 'each step undone')
})

// The canvas can be moved with any tool, also in the middle of drawing.
await run('pan-while-drawing', async ({ eq, ok }) => {
  const near = (got, want, what) => ok(Math.abs(got - want) <= 3, `${what}: ${got}, expected ${want}`)
  const go = async (x, y) => page.mouse.move(...(await at(x, y)), { steps: 5 })
  // The wheel button with the frame tool, nothing drawn.
  await clear()
  await tool('KeyF')
  await go(400, 300)
  await page.mouse.down({ button: 'middle' })
  await go(500, 350)
  await page.mouse.up({ button: 'middle' })
  eq((await items()).length, 0, 'the wheel button draws nothing')

  for (const how of ['middle', 'space', 'wheel']) {
    await clear()
    await tool('KeyF')
    await go(600, 500)
    await page.mouse.down()
    await go(700, 560)
    if (how === 'middle') await page.mouse.down({ button: 'middle' })
    if (how === 'space') await page.keyboard.down('Space')
    if (how === 'wheel') {
      await page.mouse.wheel(0, 200)
      await wait(150)
    } else {
      // The canvas is pulled up by 200: the frame is not changed by that.
      await go(700, 360)
      if (how === 'middle') await page.mouse.up({ button: 'middle' })
      else await page.keyboard.up('Space')
      await go(700, 560)
    }
    await page.mouse.up()
    await wait(100)
    const list = await items()
    eq(list.map((i) => i.type), ['frame'], `${how}: one frame`)
    near(list[0]?.w, 100, `${how}: width`)
    near(list[0]?.h, 260, `${how}: height, with what the canvas moved by`)
  }

  // The drawing button let go first: the frame is there, the canvas still moves.
  await clear()
  await tool('KeyF')
  await go(400, 300)
  await page.mouse.down()
  await go(500, 400)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.up()
  await go(600, 450)
  await page.mouse.up({ button: 'middle' })
  const [f] = await items()
  near(f?.w, 100, 'let go before the wheel button: width')
})

await run('edge-moves-canvas', async ({ ok }) => {
  await clear()
  await tool('KeyF')
  const b = await stage()
  await page.mouse.move(b.x + b.width - 200, b.y + 300)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width - 5, b.y + 400, { steps: 6 })
  await wait(800)
  await page.mouse.up()
  const [f] = await items()
  ok(f?.w > 350, `a frame wider than the way of the pointer: ${f?.w}`)
  // Pressed at the edge itself: nothing runs away.
  await clear()
  await tool('KeyF')
  await page.mouse.move(b.x + b.width - 10, b.y + 300)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width - 14, b.y + 330, { steps: 3 })
  await wait(700)
  await page.mouse.up()
  const [g] = await items()
  ok(g?.w < 20, `begun at the edge: ${g?.w}`)
})

// Several of a kind are put one after another, without going back to the tool.
await run('tool-stays', async ({ eq, ok }) => {
  const active = () => page.locator('.cv-tool[aria-pressed=true]').getAttribute('aria-label')
  await clear()
  await tool('KeyN')
  const note = await active()
  await click(300, 200)
  await page.keyboard.type('A')
  await click(600, 200)
  await page.keyboard.type('B')
  eq(await active(), note, 'the tool after two notes')
  // A press on a note there is: it is typed in, no other one covers it.
  await click(300, 230)
  await page.keyboard.press('Control+End')
  await page.keyboard.type('C')
  let list = await items()
  const text = (i) => i.doc.content.map((p) => (p.content ?? []).map((n) => n.text).join('')).join('|')
  eq(list.map(text), ['AC', 'B'], 'two notes and what is in them')
  await key('Escape')
  eq(await active(), note, 'Escape ends the typing first')
  await tool('KeyR')
  await line([300, 400], [400, 500])
  // The color of the last one is the color of the next.
  await page.locator('.canvas__options .cv-opt > .cv-btn').nth(1).click()
  await page.locator('.cv-color').nth(4).click()
  await line([500, 400], [600, 500])
  list = (await items()).filter((i) => i.type === 'shape')
  eq(list.length, 2, 'shapes')
  eq(list[0].stroke, list[1].stroke, 'their color')
  await key('Escape')
  ok((await active()) !== note, 'and then puts the tool away')
  eq(await page.locator('.canvas__handle').count(), 8, 'the last one can be moved at once')
})

await run('text', async ({ eq, ok }) => {
  await clear()
  await click(400, 300, { clickCount: 2 })
  await wait(200)
  ok(await page.locator('.cv-rich__edit').isVisible(), 'a double click starts a text')
  await page.keyboard.type('Hello ')
  await page.keyboard.press('Control+KeyB')
  await page.keyboard.type('bold')
  await page.keyboard.press('Enter')
  await page.keyboard.type('line two')
  await key('Escape')
  let [i] = await items()
  eq(i.type, 'text', 'type')
  eq(i.doc.content.length, 2, 'paragraphs')
  eq(i.doc.content[0].content[1].marks, [{ type: 'bold' }], 'bold')
  ok(i.h > 40, `the item is as tall as its text: ${i.h}`)
  await focusStage()
  await key('Control+KeyI')
  // Left empty, a text is nothing.
  await click(700, 500, { clickCount: 2 })
  await key('Escape')
  eq((await items()).length, 1, 'an empty text is not kept')
  await focusStage()
  await key('Control+KeyZ')
  eq((await items()).length, 0, 'typing undone in one step')
})

await run('note-font-size', async ({ eq, ok }) => {
  await clear()
  await tool('KeyN')
  await click(500, 350)
  await page.keyboard.type('Замок у моря')
  await key('Escape')
  const [n] = await items()
  eq([n.type, n.fill], ['note', 'yellow'], 'a yellow note')
  await page.locator('.cv-select--font').selectOption({ index: 0 })
  await wait(80)
  const [m] = await items()
  ok(m.fontFamily !== n.fontFamily, 'the font is changed')
  await page.locator('.canvas__options .cv-btn[title*="Bold"], .canvas__options .cv-btn[title*="Жирн"]').click()
  const [b] = await items()
  eq(b.doc.content[0].content[0].marks, [{ type: 'bold' }], 'bold for the whole note')
})

await run('arrows', async ({ eq, ok }) => {
  await clear()
  await tool('KeyN')
  await click(350, 300)
  await page.keyboard.type('A')
  await key('Escape')
  await tool('KeyN')
  await click(800, 300)
  await page.keyboard.type('B')
  await key('Escape')
  await tool('KeyL')
  await line([350, 300], [800, 320])
  let list = await items()
  const link = list.find((i) => i.type === 'link')
  eq([link?.from.item, link?.to.item], [list[0].id, list[1].id], 'joined')
  // Its label, by a double click on the middle.
  await key('Escape')
  await click(575, 300, { clickCount: 2 })
  await page.keyboard.type('sister')
  await key('Enter')
  list = await items()
  eq(list.find((i) => i.type === 'link').label, 'sister', 'label')
  // The arrow goes with what it is on.
  const before = await page.locator('.cv-svg path').first().getAttribute('d')
  await line([800, 330], [800, 500])
  ok(before !== (await page.locator('.cv-svg path').first().getAttribute('d')), 'the arrow follows a moved note')
  await focusStage()
  await key('Delete')
  eq((await items()).map((i) => i.type), ['note'], 'an arrow goes with its end')
})

await run('arrow-in-frame', async ({ eq }) => {
  await clear()
  await tool('KeyN')
  await click(450, 350)
  await key('Escape')
  await tool('KeyF')
  await line([300, 200], [750, 520])
  await key('Escape')
  await tool('KeyL')
  await line([450, 350], [680, 480])
  const [frame, note, link] = await items()
  eq([frame.type, note.type, link.type, link.from.item, link.to.item], ['frame', 'note', 'link', note.id, undefined], 'an arrow does not cling to the frame around its start')
  await key('Escape')
  await tool('KeyL')
  await line([800, 250], [680, 480])
  eq((await items()).at(-1).to.item, frame.id, 'from outside it does')
})

await run('frame-group-lock', async ({ eq, ok }) => {
  await clear()
  await tool('KeyN')
  await click(500, 350)
  await key('Escape')
  await tool('KeyF')
  await line([300, 200], [750, 520])
  let list = await items()
  eq(list.map((i) => i.type), ['frame', 'note'], 'a frame is behind what it holds')
  await key('Escape')
  const [f0, n0] = list
  await line([310, 200], [360, 240])
  let [f1, n1] = await items()
  eq([Math.round(f1.x - f0.x), Math.round(n1.x - n0.x)], [50, 50], 'a frame moves with its contents')
  await key('Control+KeyA')
  await key('Control+KeyG')
  list = await items()
  ok(list[0].group && list[0].group === list[1].group, 'grouped')
  await key('Control+Shift+KeyG')
  ok(!(await items())[0].group, 'ungrouped')
  await key('Escape')
  await click(550, 390, { button: 'right' })
  await page.locator('.cv-menu [role=menuitem]', { hasText: /^(Lock|Закрепить|Закріпити)$/ }).click()
  await key('Control+KeyA')
  await key('Delete')
  eq((await items()).map((i) => i.type), ['note'], 'a locked thing stays')
  await click(550, 390, { button: 'right' })
  await page.locator('.cv-menu [role=menuitem]').first().click()
  ok(!(await items())[0].locked, 'unlocked')
})

await run('colors-and-sliders', async ({ eq, ok }) => {
  await clear()
  await tool('KeyP')
  const button = page.locator('.canvas__options .cv-opt > .cv-btn').first()
  const slider = page.locator('.cv-slider input').nth(1)
  // Whole percents, and the handle under the pointer.
  const s = await slider.boundingBox()
  await page.mouse.move(s.x + s.width - 9, s.y + s.height / 2)
  await page.mouse.down()
  await page.mouse.move(s.x + s.width * 0.437, s.y + s.height / 2, { steps: 5 })
  await page.mouse.up()
  const shown = parseInt(await page.locator('.cv-slider__value').nth(1).textContent(), 10)
  ok(shown > 38 && shown < 48, `opacity where the pointer is: ${shown}`)
  await slider.press('ArrowRight')
  eq(await page.locator('.cv-slider__value').nth(1).textContent(), `${shown + 1}%`, 'an arrow key is one percent')
  await slider.press('PageUp')
  eq(await page.locator('.cv-slider__value').nth(1).textContent(), `${shown + 11}%`, 'a page key is ten')
  // The first color is black or white, and one's own starts from the color there is.
  await button.click()
  await page.locator('.cv-color').first().click()
  await button.click()
  await page.locator('.cv-colors__row').last().click()
  const code = page.locator('.cv-hex input')
  ok(['#FFFFFF', '#111111'].includes(await code.inputValue()), `it starts from the color there is: ${await code.inputValue()}`)
  await code.fill('#12ab34')
  await key('Escape')
  await line([400, 300], [600, 340])
  eq((await items()).map((i) => [i.type, i.color, i.opacity]), [['stroke', '#12ab34', (shown + 11) / 100]], 'drawn as chosen')
  await button.click()
  eq(await page.locator('.cv-colors__recent .cv-color').count(), 1, 'it is among the recent ones')
  const f = await page.locator('.cv-shades').boundingBox()
  await page.mouse.click(f.x + f.width - 12, f.y + 12)
  ok(/^#[0-9A-F]{6}$/.test(await code.inputValue()) && (await code.inputValue()) !== '#12AB34', 'the field picks')
  await page.locator('.cv-color').first().click()
  eq(await page.locator('.cv-colors').count(), 0, 'closed by a choice')
  await slider.focus()
  await page.keyboard.press('PageUp')
  await tool('KeyV')
})

await run('arrange-menu', async ({ eq, ok }) => {
  await clear()
  for (const [x, y] of [[250, 200], [520, 230], [300, 480]]) {
    await tool('KeyN')
    await click(x, y)
    await key('Escape')
  }
  await focusStage()
  await key('Control+KeyA')
  await page.locator('.canvas__options .cv-btn--drop').last().click()
  const way = (n) => page.locator('.cv-arrange__way').nth(n)
  ok(await way(0).isDisabled(), 'nothing is connected: not by relations')
  const places = async () => (await items()).map((i) => [Math.round(i.x), Math.round(i.y)])
  const start = await places()
  const seen = []
  for (const [n, name] of [[2, 'row'], [3, 'column'], [1, 'grid']]) {
    ok(await way(n).isEnabled(), `${name} can be chosen`)
    await way(n).click()
    const p = await places()
    seen.push([new Set(p.map((q) => q[0])).size, new Set(p.map((q) => q[1])).size])
    ok(await way(n).isDisabled(), `${name}: the second press would do nothing`)
  }
  eq(seen, [[3, 1], [1, 3], [2, 2]], 'columns and rows of each')
  // Each enabled button of the lower part does something.
  const icons = page.locator('.cv-arrange__icons button')
  for (let i = 0; i < (await icons.count()); i++) {
    if (await icons.nth(i).isDisabled()) continue
    const before = await places()
    await icons.nth(i).click()
    ok(JSON.stringify(await places()) !== JSON.stringify(before), `button ${i} moves something`)
    await focusStage()
    await key('Control+KeyZ')
    if (!(await icons.count())) await page.locator('.canvas__options .cv-btn--drop').last().click()
  }
  await focusStage()
  for (let i = 0; i < 3; i++) await key('Control+KeyZ')
  eq(await places(), start, 'undone step by step')
  // The three dots: open, closed, open; and closed by a press elsewhere.
  await key('Control+KeyA')
  const dots = page.locator('.canvas__options [aria-haspopup=menu]')
  const menus = []
  for (let i = 0; i < 3; i++) {
    await dots.click()
    await wait(80)
    menus.push(await page.locator('.cv-menu').count())
  }
  await click(30, 60)
  menus.push(await page.locator('.cv-menu').count())
  eq(menus, [1, 0, 1, 0], 'each press of the button turns the menu')
})

await run('white-is-white', async ({ eq, ok }) => {
  await clear()
  await tool('KeyN')
  await click(400, 300)
  await page.keyboard.type('Слова')
  await key('Escape')
  await focusStage()
  await key('Control+KeyA')
  const look = () => page.evaluate(() => {
    const note = document.querySelector('.cv-note')
    const probe = document.createElement('i')
    note.append(probe)
    const css = (v) => ((probe.style.color = v), getComputedStyle(probe).color)
    const out = { ink: css('var(--cv-ink)'), paper: css('var(--cv-paper)'), back: getComputedStyle(note).backgroundColor, text: getComputedStyle(note.querySelector('.cv-rich')).color }
    probe.remove()
    return out
  })
  const pick = async (n) => {
    await page.locator('.canvas__options .cv-opt > .cv-btn').first().click()
    await page.locator('.cv-color').nth(n).click()
    await wait(150)
  }
  await pick(0)
  let l = await look()
  eq([l.back, l.text], [l.ink, l.paper], 'the color picked, with a text that is seen on it')
  await pick(4)
  l = await look()
  ok(l.back !== l.ink && l.text === l.ink, 'other colors stay soft, with the usual text')
  // A frame is the color picked for it, and what is written on it is seen.
  await clear()
  await tool('KeyT')
  await click(500, 350)
  await page.keyboard.type('Слова')
  await key('Escape')
  await tool('KeyF')
  await line([300, 200], [750, 520])
  await key('Escape')
  await click(302, 400)
  const paint = () => page.evaluate(() => ['.cv-frame', '.cv-text .cv-rich'].map((s, i) => getComputedStyle(document.querySelector(s))[i ? 'color' : 'backgroundColor']))
  const plain = await paint()
  await pick(0)
  eq(await paint(), [l.ink, l.paper], 'a frame as white as was picked')
  await page.screenshot({ path: path.join(WORK, 'white-frame.png') })
  await pick(1)
  eq(await paint(), plain, 'gray is soft, as at first')
  await pick(0)
  // Its name is read, and can be taken hold of, at any zoom.
  await click(100, 700)
  const title = page.locator('.cv-frame__title')
  const high = async () => Math.round((await title.boundingBox()).height)
  const full = await high()
  for (let i = 0; i < 5; i++) await page.locator('.canvas__zoom button').first().click()
  await wait(200)
  const small = await page.locator('.canvas__world').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a)
  ok(small < 0.6, `zoomed out: ${small}`)
  eq(await high(), full, 'the name keeps its size on screen')
  const tb = await title.boundingBox()
  await page.mouse.click(tb.x + 8, tb.y + 4)
  await wait(150)
  eq(await page.locator('.canvas__options .cv-swatch').count(), 1, 'a press on the name selects the frame, with one color to set')
  await page.screenshot({ path: path.join(WORK, 'frame-far.png') })
})

await run('copy-paste', async ({ eq, ok }) => {
  await clear()
  await tool('KeyN')
  await click(500, 350)
  await page.keyboard.type('Copy me')
  await key('Escape')
  await focusStage()
  await key('Control+KeyD')
  let list = await items()
  eq(list.length, 2, 'duplicated')
  ok(list[0].id !== list[1].id, 'with an id of its own')
  // The clipboard of the computer is not touched: the events are made here.
  const pasted = await page.evaluate(() => {
    const data = new DataTransfer()
    const copy = new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true })
    document.querySelector('.canvas__stage').dispatchEvent(copy)
    const text = data.getData('text/plain')
    document.querySelector('.canvas__stage').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    return text
  })
  eq(pasted, 'Copy me', 'as text for other programs')
  eq((await items()).length, 3, 'pasted')
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.setData('application/x-leditor-canvas', '[{"id":"x","type":"text","x":1e999,"doc":{"type":"doc","content":[{"type":"script"}]}},{"type":"evil"}, 5]')
    document.querySelector('.canvas__stage').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    const plain = new DataTransfer()
    plain.setData('text/plain', '<img src=x onerror=alert(1)>')
    document.querySelector('.canvas__stage').dispatchEvent(new ClipboardEvent('paste', { clipboardData: plain, bubbles: true, cancelable: true }))
  })
  list = await items()
  ok(list.every((i) => Number.isFinite(i.x)), 'no broken numbers are taken')
  ok((await page.locator('.canvas__world img[src="x"]').count()) === 0, 'pasted markup stays text')
})

await run('zoom-pan-view', async ({ eq, ok }) => {
  await clear()
  await tool('KeyN')
  await click(500, 350)
  await key('Escape')
  const zoom = () => page.locator('.canvas__zoom-value').textContent()
  await page.mouse.move(...(await at(500, 350)))
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -300)
  await page.keyboard.up('Control')
  await wait(150)
  const z = parseInt(await zoom(), 10)
  ok(z > 110, `Ctrl+wheel zooms: ${z}%`)
  const box0 = await page.locator('.cv-note').boundingBox()
  await page.mouse.wheel(0, 100)
  await wait(100)
  const box1 = await page.locator('.cv-note').boundingBox()
  eq(Math.round(box0.y - box1.y), 100, 'the wheel scrolls by')
  await page.keyboard.down('Space')
  await line([700, 600], [640, 560])
  await page.keyboard.up('Space')
  const box2 = await page.locator('.cv-note').boundingBox()
  eq([Math.round(box1.x - box2.x), Math.round(box1.y - box2.y)], [60, 40], 'Space and a drag move the sheet by')
  eq((await items()).length, 1, 'and draw nothing')
  // Leaving and coming back: the same place at the same zoom.
  await open('One')
  await page.waitForSelector('.ProseMirror')
  await toCanvas()
  const box3 = await page.locator('.cv-note').boundingBox()
  eq([Math.round(box3.x), Math.round(box3.y)], [Math.round(box2.x), Math.round(box2.y)], 'the view is remembered')
  await focusStage()
  await key('Control+KeyZ')
  eq((await items()).length, 0, 'what can be undone is kept while the program runs')
  await key('Control+KeyY')
})

await run('chapter-and-back', async ({ eq, ok }) => {
  await clear()
  await page.locator('.cv-tool').nth(12).click()
  await page.locator('.cv-picker__row', { hasText: 'One' }).first().click()
  eq(await count('chapter'), 1, 'a chapter is on the canvas')
  await key('Enter')
  await page.waitForSelector('.ProseMirror')
  eq(await page.locator('.editor__doc-title').textContent(), 'One', 'Enter opens the chapter')
  await page.locator('.editor__return-btn').click()
  await wait(300)
  ok(await page.locator('.canvas__stage').isVisible(), 'and the bar leads back')
  // The tree leads to the chapter on the canvas.
  await open('One')
  await label('One').click({ button: 'right' })
  await page.locator('.ctx__item', { hasText: /^(On the canvas|На холсте|На полотні)$/ }).click()
  await wait(500)
  eq(await page.locator('.canvas__mark').count(), 1, 'shown and selected')
  eq(await count('chapter'), 1, 'and not put there twice')
})

await run('cards', async ({ eq, ok }) => {
  await clear()
  await page.locator('.cv-tool').nth(11).click()
  await page.locator('.cv-picker__search').fill('Анна')
  await page.locator('.cv-picker__kind').first().click()
  ok(await page.locator('.cards-win__main .card-form__name').isVisible(), 'the window of a new card')
  eq(await page.locator('.card-form__name').inputValue(), 'Анна', 'with the name searched for')
  await page.locator('.card-form__names .card-form__input').fill('Аня, Анюта')
  await page.locator('.card-form__text').nth(1).fill('Высокая')
  await page.locator('.export__footer .btn--primary').click()
  let [c] = await cards()
  eq([c.name, c.aliases, c.workId, c.fields.appearance], ['Анна', ['Аня', 'Анюта'], 'w-book', 'Высокая'], 'the card')
  eq((await items()).map((i) => i.type), ['card'], 'the card is on the canvas')
  // Edited: seen at once.
  await focusStage()
  await key('Enter')
  await page.locator('.card-form__name').fill('Анна Грей')
  await key('Escape')
  eq(await page.locator('.cv-card__name').textContent(), 'Анна Грей', 'a new name is seen on the canvas')
  // The window of all cards leads to the card on the canvas, or puts it there.
  const place = () => page.locator('.export__footer > .btn').first()
  await openCards()
  eq(await page.locator('.cast__row').count(), 1, 'cards listed')
  await wait(300)
  await place().click()
  await wait(500)
  eq(await page.locator('.export').count(), 0, 'the window is closed')
  eq(await page.locator('.canvas__mark').count(), 1, 'shown on the canvas')
  eq(await count('card'), 1, 'and not put there twice')
  await focusStage()
  await key('Delete')
  eq(await count('card'), 0, 'taken off')
  await openCards()
  await wait(900)
  await place().click()
  await wait(500)
  eq(await count('card'), 1, 'and put back')
  // One more from the list, and away again.
  await openCards()
  await page.locator('.cards-win__acts .btn').first().click()
  await page.locator('.card-form__name').fill('Лишний')
  await page.locator('.export__footer .btn--primary').click()
  await wait(300)
  eq(await page.locator('.cast__row').count(), 2, 'a new card in the list')
  // Of another kind it goes to another place in the list, and stays chosen.
  const kind = page.locator('.cards-win__main select').first()
  const pickKind = async (n) => {
    await kind.click()
    await page.locator('select:open option').nth(n).click()
    await wait(150)
  }
  await kind.click()
  await key('Escape')
  eq([await page.locator('select:open').count(), await page.locator('.cards-win__main').count()], [0, 1], 'Escape closes the list only')
  await pickKind(2)
  eq([await kind.inputValue(), await page.locator('.card-form__name').inputValue()], ['item', 'Лишний'], 'the kind is changed')
  await pickKind(0)
  eq(await page.locator('.cast__row.is-active .cast__name').textContent(), 'Лишний', 'and it is the chosen one')
  await page.screenshot({ path: path.join(WORK, 'cards.png') })
  await page.locator('.card-form__delete').click()
  await page.locator('.modal__btn--primary').click()
  await wait(300)
  eq(await page.locator('.cast__row').count(), 1, 'deleted')
  eq(await page.locator('.card-form__name').inputValue(), 'Анна Грей', 'the one beside it is shown')
  await key('Escape')
})

await run('ai-cards', async ({ eq, ok }) => {
  await page.evaluate(async (baseUrl) => {
    const profile = { id: 'a', name: 'Fake', kind: 'openai', baseUrl, model: 'm' }
    const s = await window.api.settings.get()
    await window.api.settings.set({ ai: { ...s.ai, profiles: [profile], activeProfileId: 'a' } })
  }, MODEL)
  await page.reload()
  await page.waitForSelector('.canvas__stage')
  await wait(400)
  asked.length = 0
  reply = (system) =>
    system.includes('one and the same') ? '{"same":[]}' :
    system.includes('from notes taken') ? JSON.stringify({ cards: [{ card: 1, fields: [{ field: 'appearance', text: 'Зелёные глаза, русые волосы', from: [1] }, { field: 'goal', text: 'Выдумка', from: [] }] }] }) :
    'Конечно! ```json\n' +
    JSON.stringify({
      cards: [
        {
          kind: 'character',
          name: 'Аня',
          aliases: ['Аннушка'],
          facts: [
            { field: 'appearance', text: 'Зелёные глаза', quote: 'Ее зеленые глаза блестели от слез' },
            { field: 'goal', text: 'Хочет стать королевой', quote: 'я стану королевой этого мира' },
            { field: 'toString', text: 'x', quote: 'Анна вошла в комнату' }
          ]
        },
        { kind: 'character', name: 'Борис', facts: [{ field: 'role', text: 'Брат Анны', quote: 'Борис, её брат, молча стоял у окна' }] },
        { kind: 'dragon', name: 'Змей', facts: [] }
      ]
    }) +
    '\n```'
  await aiTask(0)
  await page.locator('.export__footer .btn--primary').click()
  await page.waitForSelector('.found', { timeout: 10_000 })
  await page.waitForFunction(() => !document.querySelector('.export__progress'))
  eq(asked.length, 3, 'requests: the reading, who is the same, and the cards written up')
  ok(asked[1].system.includes('one and the same') && asked[1].user.includes('Борис'), 'who is the same is asked')
  ok(asked[2].user.includes('Зелёные глаза') && !asked[2].user.includes('королевой'), 'only what the book confirms is written up')
  ok(asked[0].user.includes('Борис, её брат') && asked[0].user.includes('карие глаза'), 'both chapters of the book are sent')
  ok(!asked[0].user.includes('Абзац'), 'and no others')
  eq(await page.locator('.found').count(), 2, 'cards found')
  eq(await page.locator('.fact').count(), 2, 'one line for each field, and no invented ones')
  ok(/: 1/.test(await page.locator('.export__status').textContent()), 'the user is told that a fact was left out')
  await page.locator('.quotes__toggle').first().click()
  eq(await page.locator('.quote__text').count(), 1, 'the quote, on demand')
  const h = await page.locator('.export__footer .btn').evaluateAll((l) => l.map((b) => [b.offsetHeight, b.scrollHeight <= b.offsetHeight]))
  ok(h.every(([height, fits]) => fits && height === h[0][0]), `the buttons keep their height: ${JSON.stringify(h)}`)
  await page.screenshot({ path: path.join(WORK, 'review.png') })
  await page.locator('.export__footer .btn--primary').click()
  await wait(300)
  const list = await cards()
  eq(list.map((c) => c.name), ['Анна Грей', 'Борис'], 'cards after')
  eq(list[0].fields.appearance, 'Высокая\nЗелёные глаза, русые волосы', 'what the author wrote stays')
  ok(!list[0].fields.goal, 'the unproven fact is not taken')
  eq(list[0].sources, [{ field: 'appearance', docId: 'w-one', quote: 'Её зелёные глаза блестели от слёз' }], 'the quote in the words of the chapter')
  eq((await items()).filter((i) => i.type === 'card').length, 2, 'the new card is on the canvas')
})

await run('no-relations-yet', async ({ eq, ok }) => {
  await focusStage()
  await key('Control+KeyA')
  // Cards have no properties: the bar begins with a button, not with a line.
  const lead = await page.locator('.canvas__options').evaluate((bar) => {
    const first = [...bar.children].find((e) => e.getBoundingClientRect().width > 0)
    return Math.round(first.getBoundingClientRect().left - bar.getBoundingClientRect().left)
  })
  eq(lead, 5, 'no empty place before the first button')
  await page.locator('.canvas__options .cv-btn--drop').last().click()
  ok(await page.locator('.cv-arrange__way--find small').isVisible(), 'the menu says there are no relations')
  await page.screenshot({ path: path.join(WORK, 'no-relations.png') })
  await page.locator('.cv-arrange__way').first().click()
  await page.waitForSelector('.collect__setup')
  ok(await page.locator('.collect__setup input[type=radio]').nth(1).isChecked(), 'relations are what is offered')
  await key('Escape')
  await focusStage()
  await key('Escape')
})

await run('ai-relations', async ({ eq, ok }) => {
  const cardsAt = async () => (await items()).filter((i) => i.type === 'card')
  reply = (system) => system.includes('relationship chart') ? JSON.stringify({ relations: [{ pair: 1, from: 'Борис', label: 'брат', notes: [1] }] }) : JSON.stringify({ relations: [
    { from: 'Борис', to: 'Анна', label: 'брат', quote: 'Борис, её брат, молча стоял у окна' },
    { from: 'Борис', to: 'Анна', label: 'младший брат', quote: 'Борис, её брат, молча стоял у окна' },
    { from: 'Анна', to: 'Борис', label: 'враг', quote: 'она ненавидела его всей душой' },
    { from: 'Анна', to: 'Никто', label: 'друг', quote: '' }
  ] })
  await aiTask(1)
  await page.locator('.export__footer .btn--primary').click()
  await page.waitForSelector('.fact__relation', { timeout: 10_000 })
  eq(await page.locator('.fact .fact__check').evaluateAll((l) => l.map((e) => e.checked)), [true, false], 'proven ones are picked')
  await page.locator('.export__footer .btn--primary').click()
  const list = await items()
  const link = list.filter((i) => i.type === 'link')
  eq(link.map((l) => l.label), ['брат'], 'one arrow with one label, however it was called in the chapters')
  const [a, b] = await cardsAt()
  ok(Math.abs(a.x - b.x) >= 400 || Math.abs(a.y - b.y) >= 200, `the cards are arranged, with room for the label: ${JSON.stringify([a, b].map((c) => [c.x, c.y]))}`)
  const label = page.locator('.cv-link-label')
  const height = async () => Math.round((await label.boundingBox()).height)
  await page.mouse.move(5, 5)
  const zoom = await page.locator('.canvas__world').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a)
  const full = await label.evaluate((el) => el.offsetHeight)
  eq(await height(), Math.round(full * zoom), 'the label is as big as the zoom says')
  await label.hover()
  eq(await height(), Math.round(full * Math.max(1, zoom)), 'under the pointer it is never smaller than usual')
  await focusStage()
  await key('Control+KeyZ')
  eq(await count('link'), 0, 'undone in one step')
  await key('Control+KeyY')
})

await run('ai-contradictions', async ({ eq, ok }) => {
  asked.length = 0
  reply = (system, user) => {
    if (system.includes('continuity')) {
      const lines = user.split('\n')
      const n = (part) => lines.findIndex((l) => l.includes(part)) + 1
      return JSON.stringify({ contradictions: [{ a: n('Зелёные глаза'), b: n('Карие глаза'), why: 'Цвет глаз разный' }, { a: 99, b: 1, why: '' }] })
    }
    return JSON.stringify({ cards: [{ kind: 'character', name: 'Анна', facts: [
      { field: 'appearance', text: 'Зелёные глаза', quote: 'Её зелёные глаза блестели' },
      { field: 'appearance', text: 'Карие глаза', quote: 'Анна открыла карие глаза' }
    ] }] })
  }
  await aiTask(2)
  await page.locator('.export__footer .btn--primary').click()
  await page.waitForSelector('.clash', { timeout: 10_000 })
  eq(await page.locator('.clash').count(), 1, 'contradictions')
  await page.screenshot({ path: path.join(WORK, 'clash.png') })
  // To the place in the chapter, and back to the list.
  await page.locator('.clash .fact__quote').last().click()
  await page.waitForSelector('.ProseMirror')
  await wait(500)
  eq(await page.locator('.editor__doc-title').textContent(), 'Two', 'the quote opens its chapter')
  ok(await page.locator('.ProseMirror .search-match, .ProseMirror [class*=search]').count(), 'the words are marked')
  await key('Escape')
  await page.locator('.editor__return-btn').click()
  await aiTask(2)
  eq(await page.locator('.clash').count(), 1, 'the list is still there')
  await key('Escape')
})

await run('ai-bad-reply', async ({ eq, ok }) => {
  reply = () => 'Извините, я не могу.'
  asked.length = 0
  await aiTask(0)
  await again()
  await aiTaskPick(0)
  await page.locator('.export__footer .btn--primary').click()
  await page.waitForFunction(() => !document.querySelector('.export__progress') && document.querySelector('.export__empty'))
  await wait(200)
  eq(asked.length, 2, 'asked once more')
  ok(/: 1/.test(await page.locator('.export__status').textContent()), 'the user is told that a reply was not read')
  await key('Escape')
})

// One character under several names is one card; the author has the last word.
await run('ai-same-character', async ({ eq, ok }) => {
  const person = (name, text, aliases = []) => ({ kind: 'character', name, aliases, facts: [{ field: 'role', text, quote: 'Борис, её брат, молча стоял у окна' }] })
  reply = (system, user) => {
    if (system.includes('one and the same')) {
      const n = (name) => Number(new RegExp(`^(\\d+)\\. \\[character\\] ${name}`, 'm').exec(user)?.[1])
      return JSON.stringify({ same: [{ cards: [n('Марфа Ильина'), n('Старая хозяйка')], name: 'Марфа Ильина' }] })
    }
    if (system.includes('from notes taken')) return '{"cards":[]}'
    return JSON.stringify({ cards: [person('Марфа', 'Живёт в доме'), person('Марфа Ильина', 'Вдова'), person('Старая хозяйка', 'Сдаёт комнаты'), person('Глеб', 'Сосед ' + 'который всё знает '.repeat(12), ['Глебушка '.repeat(12), 'ъ'.repeat(120)])] })
  }
  await aiTask(0)
  await again()
  await aiTaskPick(0)
  await page.locator('.export__footer .btn--primary').click()
  await page.waitForSelector('.found', { timeout: 10_000 })
  await page.waitForFunction(() => !document.querySelector('.export__progress'))
  const names = () => page.locator('input.found__name').evaluateAll((l) => l.map((e) => e.value).sort())
  eq(await names(), ['Глеб', 'Марфа Ильина'], 'one card for each')
  const joined = await page.locator('.found__joined').textContent()
  ok(joined.includes('Старая хозяйка') && joined.includes('Марфа'), `what it is made of is shown: ${joined}`)
  await page.screenshot({ path: path.join(WORK, 'same.png') })
  const wide = await page.evaluate(() => {
    const box = document.querySelector('.export').getBoundingClientRect()
    const list = document.querySelector('.collect__found')
    if (list.scrollWidth > list.clientWidth) return ['the list scrolls sideways']
    return [...document.querySelectorAll('.export *')].filter((e) => e.getBoundingClientRect().right > box.right + 1).map((e) => e.className)
  })
  eq(wide, [], 'long words stay inside the window')
  await page.locator('.found__joined button').click()
  eq(await names(), ['Глеб', 'Марфа', 'Марфа Ильина', 'Старая хозяйка'], 'taken apart')
  const card = page.locator('.found', { has: page.locator('input.found__name[value="Марфа Ильина"]') })
  await card.locator('.found__join').selectOption({ label: 'Глеб' })
  eq(await names(), ['Марфа', 'Марфа Ильина', 'Старая хозяйка'], 'joined by hand')
  await key('Escape')
})

// Several requests at once; the ones that are done stay when it is stopped.
await run('ai-parallel-stop', async ({ eq, ok }) => {
  const long = (n) => Array.from({ length: 300 }, (_, i) => para(`Глава ${n}, строка ${i}: ${'снег шёл весь день и всю ночь, '.repeat(3)}`))
  for (const id of ['w-one', 'w-two']) {
    const file = path.join(PROJECT, 'content', `${id}.json`)
    fs.copyFileSync(file, `${file}.kept`)
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'))
    fs.writeFileSync(file, JSON.stringify({ type: 'doc', content: [...doc.content, ...long(id), ...long(id)] }))
  }
  let n = 0
  asked.length = 0
  reply = (system) => {
    if (system.includes('one and the same')) return '{"same":[]}'
    if (system.includes('from notes taken')) return JSON.stringify({ cards: [{ card: 1, fields: [{ field: 'role', text: 'Гостья в доме', from: [1] }] }] })
    // The first is answered; the rest are left waiting.
    if (n++ > 0) return new Promise(() => {})
    return JSON.stringify({ cards: [{ kind: 'character', name: 'Марфа', facts: [{ field: 'role', text: 'Гостья', quote: 'снег шёл весь день' }] }] })
  }
  await aiTask(0)
  await again()
  await aiTaskPick(0)
  await page.locator('.export__footer .btn--primary').click()
  await page.waitForSelector('.collect__name', { timeout: 10_000 })
  await wait(1200)
  eq(await page.locator('.found').count(), 0, 'no loose notes are shown while it reads')
  eq(asked.length, 4, 'three at once, and one more after the first reply')
  const status = await page.locator('.collect__progress').textContent()
  ok(/\d:\d\d/.test(status) && /One|Two/.test(status), `what is going on is shown: ${status}`)
  await page.screenshot({ path: path.join(WORK, 'collecting.png') })
  await page.locator('.export__footer .btn').first().click()
  await page.waitForSelector('.found')
  eq(asked.length, 6, 'enough read: only who is the same, and the cards written up')
  eq(await page.locator('.found .fact .fact__text').inputValue(), 'Гостья в доме', 'from what was found')
  eq(await page.locator('.collect__progress').count(), 0, 'and it runs no more')
  await again()
  await key('Escape')
  for (const id of ['w-one', 'w-two']) fs.renameSync(path.join(PROJECT, 'content', `${id}.json.kept`), path.join(PROJECT, 'content', `${id}.json`))
})

await run('chat-knows-cards', async ({ eq, ok }) => {
  reply = () => 'ok'
  asked.length = 0
  await page.locator('.chat__input').fill('Кто Анна?')
  await page.keyboard.press('Enter')
  await wait(1200)
  const { system } = asked[0] ?? { system: '' }
  ok(system.includes('Анна Грей') && system.includes('Высокая'), 'the cards are in the context')
  ok(system.includes('open canvas'), 'the open canvas too')
  ok(/Борис -> Анна Грей: брат/.test(system), 'with its arrows')
  await page.locator('.chat__chip', { hasText: /Cards|Карточки|Картки/ }).click()
  await page.locator('.chat__input').fill('А теперь?')
  await page.keyboard.press('Enter')
  await wait(1200)
  ok(asked[1] && !asked[1].system.includes('Высокая'), 'switched off, they are not sent')
})

await run('restart', async ({ eq, ok }) => {
  const before = await items()
  await app.close()
  await launch()
  await page.waitForSelector('.canvas__stage')
  await wait(500)
  ok(await page.locator('.canvas__stage').isVisible(), 'the canvas is open again')
  eq(await items(), before, 'with everything on it')
  eq(await page.locator('.cv-card--story').count() > 0, true, 'cards are drawn')
})

await run('cards-follow-the-book', async ({ eq, ok }) => {
  const file = path.join(PROJECT, 'cards.json')
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'))
  const own = read().cards.filter((c) => c.sources.some((s) => s.docId === 'w-one')).map((c) => c.id)
  ok(own.length > 0, 'cards with quotes')
  const homes = () => [...new Set(read().cards.filter((c) => own.includes(c.id)).map((c) => c.workId))]
  // As 1.0.40 left them: the book was in a folder, and was taken out of it.
  await app.close()
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  m.tree.push({ id: 'w-shelf', type: 'folder', title: 'Shelf', children: [] })
  fs.writeFileSync(manifestPath, JSON.stringify(m))
  const { homesChecked, ...old } = read()
  ok(homesChecked, 'a new file is marked')
  const cards = old.cards.map((c) => (own.includes(c.id) ? { ...c, workId: 'w-shelf' } : c))
  fs.writeFileSync(file, JSON.stringify({ ...old, cards }))
  await launch()
  await wait(1200)
  eq(homes(), ['w-book'], 'given back to the book')
  // Into the folder (still found by its own id) and, with a card made there, out.
  const move = (parent, index) => page.evaluate(([p, to, i]) => window.api.tree.move(p, ['w-book'], to, i), [PROJECT, parent, index])
  await move('w-shelf', 0)
  await app.close()
  fs.writeFileSync(file, JSON.stringify({ ...read(), cards }))
  await launch()
  const row = (title) => page.locator('.tree__row', { has: page.locator('.tree__label', { hasText: new RegExp(`^${title}$`) }) })
  await row('Book').scrollIntoViewIfNeeded()
  await wait(200)
  await row('Book').dragTo(row('Shelf'), { targetPosition: { x: 40, y: 3 } })
  await wait(1500)
  ok(JSON.parse(fs.readFileSync(manifestPath, 'utf8')).tree.some((n) => n.id === 'w-book'), 'the book is out of the folder')
  eq(homes(), ['w-book'], 'its cards went with it')
})

await run('damaged-cards', async ({ eq, ok }) => {
  const file = path.join(PROJECT, 'cards.json')
  const kept = fs.readFileSync(file, 'utf8')
  await app.close()
  fs.writeFileSync(file, '{ damaged')
  await launch()
  await page.waitForSelector('.canvas__stage')
  await page.locator('.canvas__bar > .cv-btn--text').last().click()
  await page.waitForSelector('.export .assist__error')
  ok((await page.locator('.export .assist__error').textContent()).length > 20, 'the window says what is wrong')
  await key('Escape')
  await app.close()
  eq(fs.readFileSync(file, 'utf8'), '{ damaged', 'nothing is written over the file')
  fs.writeFileSync(file, kept)
  await launch()
  await page.waitForSelector('.canvas__stage')
})

await run('delete-to-trash', async ({ eq, ok }) => {
  const file = path.join(PROJECT, 'canvases', `${canvasId()}.json`)
  // One more canvas, renamed; then the first is deleted.
  const menu = async (i) => {
    await page.locator('.canvas__name-btn').click()
    await page.locator('.canvas__list-item').nth(i).click()
    await wait(500)
  }
  await menu(1)
  const names = async () => {
    await page.locator('.canvas__name-btn').click()
    const l = await page.locator('.canvas__list-item span').allTextContents()
    await page.locator('.canvas__name-btn').click()
    return l
  }
  ok(/ 2$/.test((await names())[1] ?? ''), 'a second canvas')
  await menu(3)
  await page.locator('.canvas__rename').fill('Карта мира')
  await key('Enter')
  await wait(400)
  eq((await names())[1], 'Карта мира', 'renamed')
  await menu(0)
  await menu(4)
  await page.locator('.modal__btn--primary').click()
  await wait(500)
  ok((await page.locator('.canvas__name').textContent().catch(() => '')) !== 'Canvas', 'a deleted canvas closes')
  await page.locator('.dock__tab').first().click()
  ok(fs.existsSync(file), 'in the trash its file stays')
  await page.locator('.trash__header').click()
  await page.locator('.trash__clear').click()
  await page.locator('.modal__btn--primary').click()
  await wait(700)
  ok(!fs.existsSync(file), 'erased with the trash')
})

await app.close()
server.close()
const failed = results.filter((r) => r.fails.length)
console.log(`\n${results.length - failed.length}/${results.length} passed. Pictures: ${WORK}`)
process.exit(failed.length ? 1 : 0)
