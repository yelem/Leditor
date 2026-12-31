// Behavior checks for how the editor feels: mouse selection that leaves the
// page, and chapters coming back exactly as they were left (selection, scroll,
// no jumps). See README.md.
// Usage: node tests/ui-behavior/behavior.mjs [case-regex]   (after npm run build)
import { _electron as electron } from 'playwright-core'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { createRequire } from 'node:module'
import { buildProject } from '../editor-e2e/fixture.mjs'
import { writeLauncher } from '../launch.mjs'

const REPO = path.resolve(import.meta.dirname, '../..')
const require = createRequire(path.join(REPO, 'package.json'))
const ELECTRON = require('electron')
const ONLY = process.argv[2] ? new RegExp(process.argv[2]) : null
// Runs of different modes may go side by side.
const WORK = path.join(os.tmpdir(), `leditor-ui-behavior${process.env.UI_MODES ? `-${process.env.UI_MODES}` : ''}`)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** Editor layouts every case runs in. */
const MODES = [
  { name: 'plain', settings: {} },
  { name: 'pages', settings: { pageBreaks: true } },
  { name: 'typewriter', settings: { typewriterMode: true } }
].filter((m) => !process.env.UI_MODES || process.env.UI_MODES.split(',').includes(m.name))

fs.rmSync(WORK, { recursive: true, force: true })
fs.mkdirSync(WORK, { recursive: true })

let app
let page
const results = []

async function launch(mode) {
  const project = path.join(WORK, `${mode.name}.bookproj`)
  buildProject(project)
  const manifestPath = path.join(project, 'project.json')
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  Object.assign(manifest.settings, mode.settings)
  // A second work: a top-level folder with a chapter (after the others).
  manifest.tree.push({
    id: 't-book',
    type: 'folder',
    title: 'Book',
    children: [{ id: 't-bookch', type: 'document', title: 'BookChapter', children: [] }]
  })
  fs.writeFileSync(
    path.join(project, 'content', 't-bookch.json'),
    JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Глава книги.' }] }] })
  )
  fs.writeFileSync(manifestPath, JSON.stringify(manifest))
  const launcher = writeLauncher(path.join(WORK, 'launcher.js'), path.join(WORK, `udata-${mode.name}`))
  app = await electron.launch({ executablePath: ELECTRON, args: [launcher, project], timeout: 60_000 })
  page = await app.firstWindow()
  await page.setViewportSize({ width: 1280, height: 800 }).catch(() => {})
  await page.waitForSelector('.tree__label', { timeout: 30_000 })
  await wait(500)
}

// ----------------------------------------------------------------- helpers --

/** Editor state as the user sees it. */
const state = () =>
  page.evaluate(() => {
    const dom = document.querySelector('.ProseMirror')
    const ed = dom?.editor
    const scroll = document.querySelector('.editor__scroll')
    const sel = ed?.state.selection
    const domSel = window.getSelection()
    return {
      title: document.querySelector('.editor__doc-title')?.textContent ?? '',
      anchor: sel?.anchor ?? -1,
      head: sel?.head ?? -1,
      scrollTop: Math.round(scroll?.scrollTop ?? -1),
      focused: !!ed?.view.hasFocus(),
      // What is painted as selected: the DOM selection inside the focused
      // editor, else the greyed-out inactive selection.
      shownText: ed?.view.hasFocus()
        ? domSel.rangeCount && dom.contains(domSel.anchorNode) ? domSel.toString().length : 0
        : [...(dom?.querySelectorAll('.is-inactive-selection') ?? [])].reduce((n, el) => n + el.textContent.length, 0)
    }
  })

async function openByTree(title) {
  await page.locator('.tree__label', { hasText: new RegExp(`^${title}$`) }).first().click()
}

async function openByPalette(title) {
  await page.keyboard.press('Control+KeyO')
  await page.waitForSelector('.palette__input')
  await page.fill('.palette__input', title)
  await wait(150)
  await page.keyboard.press('Enter')
  // Closed before anything else: a press while it fades lands on its backdrop.
  await page.waitForSelector('.palette__backdrop', { state: 'detached', timeout: 3000 })
}

/** How each fixture chapter's text starts: its content is in, not just its title. */
const STARTS = { Long: 'Абзац 0.', Multi: 'Первый абзац.', Target: 'Начало', E1: '' }

async function waitTitle(title) {
  await page.waitForFunction(
    ({ title, start }) => {
      const text = document.querySelector('.ProseMirror')?.textContent ?? null
      return (
        document.querySelector('.editor__doc-title')?.textContent === title &&
        text !== null &&
        (start === '' ? text === '' : text.startsWith(start))
      )
    },
    { title, start: STARTS[title] ?? '' },
    { timeout: 5000 }
  )
  // The chapter is put in, then laid out (pages) and scrolled within a frame.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
}

/**
 * Samples the scroll offset and the first visible line every frame for `ms`:
 * a chapter that jumps shows more than one value.
 */
const sampleFrames = (ms) =>
  page.evaluate(
    (ms) =>
      new Promise((resolve) => {
        const scroll = document.querySelector('.editor__scroll')
        const frames = []
        const t0 = performance.now()
        const firstVisible = () => {
          const r = scroll.getBoundingClientRect()
          const el = document.elementFromPoint(r.left + r.width / 2, r.top + 40)
          return (el?.closest('p, h1, h2, h3, li')?.textContent ?? '').slice(0, 12)
        }
        const tick = () => {
          frames.push({ top: Math.round(scroll.scrollTop), first: firstVisible() })
          if (performance.now() - t0 < ms) requestAnimationFrame(tick)
          else resolve(frames)
        }
        tick()
      }),
    ms
  )

/** Geometry of the page, the text and the scroll area. */
const geometry = () =>
  page.evaluate(() => {
    const rect = (sel) => {
      const r = document.querySelector(sel).getBoundingClientRect()
      return { l: r.left, t: r.top, r: r.right, b: r.bottom }
    }
    return {
      page: rect('.editor__page'),
      prose: rect('.ProseMirror'),
      scroll: rect('.editor__scroll'),
      win: { w: window.innerWidth, h: window.innerHeight }
    }
  })

/** Document position the text has at a point, with the x clamped into the text. */
const posAt = (x, y) =>
  page.evaluate(
    ({ x, y }) => {
      const ed = document.querySelector('.ProseMirror').editor
      const p = ed.view.dom.getBoundingClientRect()
      const left = Math.min(Math.max(x, p.left + 2), p.right - 2)
      return ed.view.posAtCoords({ left, top: y })?.pos ?? -1
    },
    { x, y }
  )

/**
 * Screen lines (top, px) a document position is on: a position where a line
 * wraps ends one line and starts the next, so both are returned.
 */
const lineTop = (pos) =>
  page.evaluate((pos) => {
    const ed = document.querySelector('.ProseMirror').editor
    return [-1, 1].map((side) => Math.round(ed.view.coordsAtPos(pos, side).top))
  }, pos)
const sameLine = (a, b) => a.some((x) => b.some((y) => Math.abs(x - y) <= 4))

async function scrollTo(top) {
  await page.evaluate((top) => {
    document.querySelector('.editor__scroll').scrollTop = top
  }, top)
  await wait(150)
}

/** A case: name, run → list of failure strings (empty = pass). */
async function runCase(mode, name, fn) {
  const full = `${mode.name}/${name}`
  if (ONLY && !ONLY.test(full)) return
  let fails
  let info = ''
  try {
    const out = await fn()
    fails = out.fails
    info = out.info ?? ''
  } catch (e) {
    fails = [`error: ${e.message.split('\n')[0]}`]
  }
  await page.mouse.up().catch(() => {})
  for (let i = 0; i < 3; i++) await page.keyboard.press('Escape').catch(() => {})
  results.push({ case: full, fails, info })
  console.log(`${fails.length ? 'FAIL' : 'ok  '} ${full}${info ? `  [${info}]` : ''}`)
  for (const f of fails) console.log(`       ${f}`)
}

// ------------------------------------------------------------ drag cases --

/**
 * Press in the middle of the visible text, drag the pointer to (x, y) — off
 * the text — and hold it there. The selection must reach the line under the
 * pointer, as in a word processor.
 */
async function dragOff(target, { hold = 400 } = {}) {
  await openByTree('Long')
  await waitTitle('Long')
  await scrollTo(3000)
  const g = await geometry()
  const startX = g.prose.l + 40
  const startY = g.scroll.t + 200
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX + 30, startY + 10, { steps: 3 })
  const { x, y } = target(g)
  await page.mouse.move(x, y, { steps: 12 })
  await wait(hold)
  const s = await state()
  // Measured while the button is still down, on the same layout.
  const want = await posAt(0, y)
  const gotLine = await lineTop(s.head)
  const wantLine = await lineTop(want)
  await page.mouse.up()
  await wait(200)
  const released = await state()
  return { g, s, x, y, startY, want, gotLine, wantLine, released }
}

async function dragCases(mode) {
  // Beside the page at the same height (the desk to the left/right), and
  // further out over the side panels: the selection follows the pointer's line.
  const sideways = [
    ['drag-left-desk', (g) => ({ x: g.page.l - 30, y: g.scroll.t + 420 })],
    ['drag-right-desk', (g) => ({ x: g.page.r + 30, y: g.scroll.t + 420 })],
    ['drag-over-left-panel', (g) => ({ x: Math.max(5, g.scroll.l - 60), y: g.scroll.t + 420 })],
    ['drag-over-right-panel', (g) => ({ x: Math.min(g.win.w - 5, g.scroll.r + 60), y: g.scroll.t + 420 })],
    ['drag-out-of-window-left', (g) => ({ x: -40, y: g.scroll.t + 420 })]
  ]
  for (const [name, target] of sideways) {
    await runCase(mode, name, async () => {
      const { s, want, gotLine, wantLine, released } = await dragOff(target)
      const fails = []
      if (released.scrollTop !== s.scrollTop) fails.push(`view moved on release: ${s.scrollTop} → ${released.scrollTop}`)
      if (released.anchor !== s.anchor || released.head !== s.head) {
        fails.push(`selection changed on release: ${s.anchor}-${s.head} → ${released.anchor}-${released.head}`)
      }
      if (s.head <= s.anchor) fails.push(`selection did not grow down (anchor ${s.anchor}, head ${s.head})`)
      else if (!sameLine(gotLine, wantLine)) {
        fails.push(`selection ends on the line at y=${gotLine}, the pointer is on y=${wantLine}`)
      }
      return { fails, info: `head ${s.head} want≈${want}` }
    })
  }

  // Above/below the scroll area, pointer held still: keeps scrolling.
  for (const [name, dir] of [
    ['drag-hold-above', -1],
    ['drag-hold-below', 1]
  ]) {
    await runCase(mode, name, async () => {
      const before = await (async () => {
        await openByTree('Long')
        await waitTitle('Long')
        await scrollTo(3000)
        return state()
      })()
      const { s } = await dragOff(
        (g) => ({ x: (g.prose.l + g.prose.r) / 2, y: dir < 0 ? g.scroll.t - 25 : g.scroll.b + 15 }),
        { hold: 800 }
      )
      const fails = []
      const moved = s.scrollTop - before.scrollTop
      if (dir < 0 ? moved > -150 : moved < 150) fails.push(`scrolled ${moved}px while held ${dir < 0 ? 'above' : 'below'}`)
      if (dir < 0 ? s.head >= s.anchor : s.head <= s.anchor) fails.push(`selection did not grow (anchor ${s.anchor}, head ${s.head})`)
      return { fails, info: `scrolled ${moved}px` }
    })
  }

  // Off to the side and below at once (diagonal out of the page, down past
  // the status bar): scrolls and extends.
  await runCase(mode, 'drag-out-bottom-left', async () => {
    const before = (await (async () => {
      await openByTree('Long')
      await waitTitle('Long')
      await scrollTo(3000)
      return state()
    })()).scrollTop
    const { s } = await dragOff((g) => ({ x: g.page.l - 80, y: g.scroll.b + 15 }), { hold: 800 })
    const moved = s.scrollTop - before
    const fails = []
    if (moved < 150) fails.push(`scrolled ${moved}px while held below-left`)
    if (s.head <= s.anchor) fails.push(`selection did not grow (anchor ${s.anchor}, head ${s.head})`)
    return { fails, info: `scrolled ${moved}px` }
  })
}

// ------------------------------------------------------ keyboard cases --

/**
 * Shift+arrows and Shift+End grow the selection by lines, wherever the caret
 * starts (in page view also across the gaps between pages).
 */
async function keyboardCases(mode) {
  await runCase(mode, 'shift-arrows-by-lines', async () => {
    await openByTree('Long')
    await waitTitle('Long')
    const fails = []
    for (let i = 0; i < 24; i++) {
      await scrollTo(1500 + i * 517)
      const g = await geometry()
      // Lower half of the view: page gaps come into the next lines.
      await page.mouse.click(g.prose.l + 60 + (i % 5) * 70, g.scroll.t + 300 + (i % 7) * 40)
      const start = await state()
      for (let k = 0; k < 3; k++) await page.keyboard.press('Shift+ArrowDown')
      const down = await state()
      await page.keyboard.press('Shift+End')
      const end = await state()
      const grown = end.head - start.head
      // Three lines and the rest of one: well under 4 lines of ~110 chars.
      if (down.head <= start.head || grown > 600) {
        fails.push(
          `from ${start.head}: 3×Shift+↓ → ${down.head}, Shift+End → ${end.head} (${grown} chars)`
        )
      }
    }
    return { fails: fails.slice(0, 5) }
  })

  // Page view: Down from a page's last line lands on the next page's first
  // line, Up brings the caret back to the same place.
  if (mode.name === 'pages') {
    await runCase(mode, 'arrows-across-page-gap', async () => {
      await openByTree('Long')
      await waitTitle('Long')
      const fails = []
      for (let i = 0; i < 4; i++) {
        // The i-th gap in the middle of the view; the caret on the line above.
        const spot = await page.evaluate((i) => {
          const scroll = document.querySelector('.editor__scroll')
          const sp = document.querySelectorAll('.ProseMirror .pb-spacer')[i]
          if (!sp) return null
          scroll.scrollTop += sp.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 300
          const r = sp.getBoundingClientRect()
          const ed = document.querySelector('.ProseMirror').editor
          const p = ed.view.dom.getBoundingClientRect()
          return { x: p.left + 150, above: r.top - 10, below: r.bottom }
        }, i)
        if (!spot) {
          fails.push(`no page gap #${i}`)
          break
        }
        await page.mouse.click(spot.x, spot.above)
        const start = await state()
        await page.keyboard.press('ArrowDown')
        const down = await state()
        const downLine = await lineTop(down.head)
        const firstLine = await page.evaluate(
          ({ x, y }) => {
            const ed = document.querySelector('.ProseMirror').editor
            return ed.view.posAtCoords({ left: x, top: y + 0 })?.pos ?? -1
          },
          { x: spot.x, y: spot.below - (start.scrollTop - down.scrollTop) + 12 }
        )
        if (!sameLine(downLine, await lineTop(firstLine))) {
          fails.push(`gap #${i}: Down from ${start.head} went to ${down.head}, not the next page's first line (${firstLine})`)
        }
        await page.keyboard.press('ArrowUp')
        const up = await state()
        if (up.head !== start.head) fails.push(`gap #${i}: Down then Up: ${start.head} → ${down.head} → ${up.head}`)
      }
      return { fails }
    })
  }
}

// ------------------------------------------------- chapter return cases --

/** Ways to leave a chapter and to come back to it. */
const SWITCHES = {
  tree: { go: openByTree },
  palette: { go: openByPalette }
}

/**
 * The nearest point at or below (x, y) that is on a line of text — not on a
 * gap between pages, where a press selects nothing (as in Word).
 */
const onText = (x, y) =>
  page.evaluate(
    ({ x, y }) => {
      for (let dy = 0; dy < 400; dy += 6) {
        const el = document.elementFromPoint(x, y + dy)
        if (el?.closest('.ProseMirror p') && !el.closest('.pb-spacer')) return { x, y: y + dy }
      }
      return { x, y }
    },
    { x, y }
  )

/** Ways to make the selection before leaving. */
const SELECTIONS = {
  mouse: async () => {
    const g = await geometry()
    const a = await onText(g.prose.l + 60, g.scroll.t + 150)
    const b = await onText(g.prose.l + 300, a.y + 180)
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 8 })
    await page.mouse.up()
  },
  keyboard: async () => {
    const g = await geometry()
    const a = await onText(g.prose.l + 60, g.scroll.t + 150)
    await page.mouse.click(a.x, a.y)
    for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Shift+End')
  },
  caret: async () => {
    const g = await geometry()
    const a = await onText(g.prose.l + 120, g.scroll.t + 250)
    await page.mouse.click(a.x, a.y)
  }
}

async function returnCases(mode) {
  for (const [selName, makeSel] of Object.entries(SELECTIONS)) {
    for (const [swName, sw] of Object.entries(SWITCHES)) {
      for (const via of ['E1', 'Multi']) {
        await runCase(mode, `return-${selName}-${swName}-via-${via}`, async () => {
          await sw.go('Long')
          await waitTitle('Long')
          // Forget the previous case's selection: a press inside a selection
          // starts dragging the selected text (as in any editor), not a new one.
          await page.evaluate(() => document.querySelector('.ProseMirror').editor.commands.setTextSelection(1))
          await scrollTo(2000 + Math.round(Math.random() * 3000))
          await makeSel()
          await wait(250)
          const before = await state()
          if (selName !== 'caret' && before.anchor === before.head) {
            await page.screenshot({ path: path.join(WORK, `setup-fail-${mode.name}-${selName}-${swName}-${via}.png`) })
            const ctx = await page.evaluate(() => ({
              active: document.activeElement?.className,
              palette: !!document.querySelector('.palette__backdrop'),
              dom: getSelection().toString().length
            }))
            throw new Error(`setup: no selection was made ${JSON.stringify(ctx)}`)
          }
          await sw.go(via)
          await waitTitle(via)
          await wait(300)
          await sw.go('Long')
          const frames = await sampleFrames(700)
          await waitTitle('Long')
          const after = await state()
          // What the user sees on coming back (the greyed-out selection).
          await page.screenshot({ path: path.join(WORK, `${mode.name}-return-${selName}-${swName}-via-${via}.png`) })
          const fails = []
          if (after.anchor !== before.anchor || after.head !== before.head) {
            fails.push(`selection ${before.anchor}-${before.head} came back as ${after.anchor}-${after.head}`)
          }
          if (Math.abs(after.scrollTop - before.scrollTop) > 2) {
            fails.push(`scroll ${before.scrollTop} came back as ${after.scrollTop}`)
          }
          // Frames after the chapter is in: one offset only.
          const tops = [...new Set(frames.filter((f) => f.top > 0 || before.scrollTop === 0).map((f) => f.top))]
          if (tops.length > 1) fails.push(`view moved while coming back: ${tops.slice(0, 8).join(' → ')}`)
          if (before.anchor !== before.head && after.shownText === 0) {
            fails.push(`selection kept but not shown (focus ${after.focused ? 'in editor' : 'elsewhere'})`)
          }
          return {
            fails,
            info: `sel ${before.anchor}-${before.head} shown ${before.shownText}→${after.shownText} focus ${before.focused}→${after.focused}`
          }
        })
      }
    }
  }

  // Ctrl+PgDn / Ctrl+PgUp from inside the text.
  await runCase(mode, 'return-mouse-ctrl-pgdn', async () => {
    await openByTree('Long')
    await waitTitle('Long')
    await scrollTo(4000)
    await SELECTIONS.mouse()
    await wait(250)
    const before = await state()
    await page.keyboard.press('Control+PageDown')
    await waitTitle('Multi')
    await wait(300)
    await page.keyboard.press('Control+PageUp')
    const frames = await sampleFrames(700)
    await waitTitle('Long')
    const after = await state()
    const fails = []
    if (after.anchor !== before.anchor || after.head !== before.head) {
      fails.push(`selection ${before.anchor}-${before.head} came back as ${after.anchor}-${after.head}`)
    }
    if (Math.abs(after.scrollTop - before.scrollTop) > 2) fails.push(`scroll ${before.scrollTop} came back as ${after.scrollTop}`)
    const tops = [...new Set(frames.filter((f) => f.top > 0).map((f) => f.top))]
    if (tops.length > 1) fails.push(`view moved while coming back: ${tops.slice(0, 8).join(' → ')}`)
    if (after.shownText === 0) fails.push(`selection kept but not shown (focus ${after.focused ? 'in editor' : 'elsewhere'})`)
    return { fails, info: `focus ${before.focused}→${after.focused}` }
  })

  // After coming back, the first click into the text must not jump the view
  // and Shift+click must extend the remembered selection.
  await runCase(mode, 'return-then-shift-click', async () => {
    await openByTree('Long')
    await waitTitle('Long')
    await scrollTo(3500)
    await SELECTIONS.caret()
    await wait(200)
    const before = await state()
    await openByTree('E1')
    await waitTitle('E1')
    await openByTree('Long')
    await waitTitle('Long')
    await wait(300)
    const g = await geometry()
    await page.keyboard.down('Shift')
    await page.mouse.click(g.prose.l + 200, g.scroll.t + 450)
    await page.keyboard.up('Shift')
    await wait(200)
    const after = await state()
    const fails = []
    if (after.anchor !== before.anchor) fails.push(`Shift+click extended from ${after.anchor}, the caret was at ${before.anchor}`)
    if (Math.abs(after.scrollTop - before.scrollTop) > 2) fails.push(`scroll ${before.scrollTop} → ${after.scrollTop} on click`)
    return { fails }
  })
}

// ------------------------------------------------------- empty chapters --

/**
 * Nothing selected in an empty chapter: no selection there has any text, but
 * the browser still paints the selected empty line as a caret-sized block
 * over the "Start writing…" placeholder.
 */
const emptyChapterSelection = () =>
  page.evaluate(() => {
    const dom = document.querySelector('.ProseMirror')
    const sel = dom.editor.state.selection
    const d = getSelection()
    return {
      text: dom.textContent,
      state: `${sel.toJSON().type} ${sel.from}-${sel.to}`,
      stateEmpty: sel.empty,
      domEmpty: !d.rangeCount || !dom.contains(d.anchorNode) || d.isCollapsed,
      dom: d.rangeCount ? `${d.anchorNode?.nodeName}:${d.anchorOffset}→${d.focusNode?.nodeName}:${d.focusOffset}` : 'none'
    }
  })

function checkNoBlock(s, how) {
  const fails = []
  if (s.text !== '') fails.push(`${how}: chapter is not empty ("${s.text.slice(0, 20)}")`)
  if (!s.stateEmpty) fails.push(`${how}: editor selection ${s.state} in an empty chapter`)
  if (!s.domEmpty) fails.push(`${how}: a selection block is painted in an empty chapter (${s.dom}, state ${s.state})`)
  return fails
}

async function emptyChapterCases(mode) {
  // A selection remembered while the chapter had text; the text is gone by
  // the time the chapter is opened again (another program, a restored
  // backup, an older version of the app).
  await runCase(mode, 'empty-stale-range', async () => {
    const file = path.join(WORK, `${mode.name}.bookproj`, 'content', 't-e4.json')
    const text = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Несколько слов текста в главе.' }] }] }
    fs.writeFileSync(file, JSON.stringify(text))
    await openByTree('E4')
    await page.waitForFunction(() => document.querySelector('.ProseMirror')?.textContent.startsWith('Несколько'))
    await page.evaluate(() => document.querySelector('.ProseMirror').editor.commands.setTextSelection({ from: 3, to: 20 }))
    await openByTree('E5')
    await waitTitle('E5')
    fs.writeFileSync(file, JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] }))
    await openByTree('E4')
    await waitTitle('E4')
    await page.mouse.click(5, 5) // nothing; then focus the text as a user would
    await page.locator('.ProseMirror').focus()
    await wait(150)
    return { fails: checkNoBlock(await emptyChapterSelection(), 'reopened') }
  })

  // A remembered "select all" in an empty chapter (written before the app
  // stopped Ctrl+A there), read back after a restart.
  await runCase(mode, 'empty-saved-select-all', async () => {
    await wait(1500) // pending selections written
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((k) => k.startsWith('book-editor.selection:'))
      const map = JSON.parse(localStorage.getItem(key) ?? '{}')
      map['t-e6'] = { type: 'all', anchor: 0, head: 2 }
      localStorage.setItem(key, JSON.stringify(map))
    })
    await page.reload()
    await page.waitForSelector('.tree__label', { timeout: 30_000 })
    await openByTree('E6')
    await waitTitle('E6')
    await page.locator('.ProseMirror').focus()
    await wait(150)
    return { fails: checkNoBlock(await emptyChapterSelection(), 'after restart') }
  })

  // Everything selected in a chapter with text, then an empty chapter opened
  // from the tree (the browser's selection outlived the switch).
  for (const [name, open] of [
    ['empty-after-select-all-tree', () => openByTree('E9')],
    ['empty-after-select-all-palette', () => openByPalette('E9')]
  ]) {
    await runCase(mode, name, async () => {
      await openByTree('Multi')
      await waitTitle('Multi')
      await page.locator('.ProseMirror').click()
      await page.keyboard.press('Control+KeyA')
      await open()
      await waitTitle('E9')
      await wait(150)
      const fails = checkNoBlock(await emptyChapterSelection(), 'opened')
      await page.locator('.ProseMirror').click()
      fails.push(...checkNoBlock(await emptyChapterSelection(), 'clicked into'))
      return { fails }
    })
  }

  // The mouse in an empty chapter: a drag, a double and a triple click.
  await runCase(mode, 'empty-mouse', async () => {
    await openByTree('E7')
    await waitTitle('E7')
    const g = await geometry()
    const fails = []
    const x = g.prose.l + 20
    const y = g.prose.t + 12
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 300, y + 120, { steps: 6 })
    await page.mouse.up()
    fails.push(...checkNoBlock(await emptyChapterSelection(), 'drag'))
    await page.screenshot({ path: path.join(WORK, `${mode.name}-empty-drag.png`) })
    await wait(600)
    await page.mouse.dblclick(x, y)
    fails.push(...checkNoBlock(await emptyChapterSelection(), 'double click'))
    await wait(600)
    await page.mouse.click(x, y, { clickCount: 3 })
    fails.push(...checkNoBlock(await emptyChapterSelection(), 'triple click'))
    await page.keyboard.press('Control+KeyA')
    fails.push(...checkNoBlock(await emptyChapterSelection(), 'Ctrl+A'))
    return { fails }
  })
}

// -------------------------------------------------------------- dialogs --

/** Keys typed into a dialog opened from the palette do not reach the text behind it. */
async function dialogCases(mode) {
  await runCase(mode, 'dialog-takes-focus', async () => {
    await openByTree('Multi')
    await waitTitle('Multi')
    await page.locator('.ProseMirror').click()
    const before = await page.evaluate(() => document.querySelector('.ProseMirror').textContent)
    await page.keyboard.press('Control+KeyP')
    await page.waitForSelector('.palette__input')
    await page.fill('.palette__input', 'Statistics')
    await wait(150)
    await page.keyboard.press('Enter')
    await page.waitForSelector('[aria-modal="true"]')
    await wait(200)
    await page.keyboard.type('zz')
    const after = await page.evaluate(() => ({
      text: document.querySelector('.ProseMirror').textContent,
      inDialog: !!document.activeElement?.closest('[aria-modal="true"]')
    }))
    const fails = []
    if (after.text !== before) fails.push('keys typed with the dialog open went into the chapter')
    if (!after.inDialog) fails.push('the dialog did not take the focus')
    return { fails }
  })

  // Marker colors: chosen, changed from the caret alone, kept in the file.
  await runCase(mode, 'marker-colors', async () => {
    const fails = []
    const marks = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('.ProseMirror mark')].map((m) => [m.textContent, m.dataset.color ?? null])
      )
    const expect = async (what, want) => {
      await wait(150)
      const got = await marks()
      if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`${what}: ${JSON.stringify(got)}`)
    }
    const pick = async (color) => {
      await page.locator('.fmt__marker-more').click()
      const i = [null, 'yellow', 'orange', 'red', 'pink', 'purple', 'blue', 'teal', 'green', 'gray'].indexOf(color)
      await page.locator('.fmt__marker-colors button').nth(i).click()
    }
    await openByTree('E9')
    await waitTitle('E9')
    await page.locator('.ProseMirror').click()
    await page.keyboard.press('Control+End')
    await page.keyboard.type('One two')
    for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowLeft')
    await pick('blue')
    await expect('blue on the selection', [['two', 'blue']])
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowLeft')
    await pick('green')
    await expect('green from the caret', [['two', 'green']])
    await page.keyboard.press('Control+End')
    for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowLeft')
    await page.keyboard.press('Control+Shift+KeyH')
    await expect('the shortcut clears its own color', [])
    await page.keyboard.press('Control+Shift+KeyH')
    await expect('the shortcut marks with the last color', [['two', 'green']])
    await wait(1500)
    await openByTree('Multi')
    await waitTitle('Multi')
    await openByTree('E9')
    await page.waitForFunction(() => document.querySelector('.ProseMirror')?.textContent === 'One two')
    await expect('after reopening', [['two', 'green']])
    // Only names from the list get in from a paste.
    await page.locator('.ProseMirror').click()
    await page.keyboard.press('Control+End')
    await page.evaluate(() => {
      const data = new DataTransfer()
      data.setData('text/html', '<p><mark data-color="red;background:url(x)" style="background:red">bad</mark></p>')
      document
        .querySelector('.ProseMirror')
        .dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    })
    await wait(150)
    if (!(await marks()).some(([text, color]) => text.includes('bad') && color === null))
      fails.push(`paste: ${JSON.stringify(await marks())}`)
    await page.evaluate(() => localStorage.removeItem('book-editor.highlightColor'))
    return { fails }
  })
}

// ---------------------------------------------------------------- notes --

/** Tab in a chapter's notes types a tab, which survives saving and reopening. */
async function notesCases(mode) {
  await runCase(mode, 'notes-tab', async () => {
    const NOTES = '.notes .ProseMirror'
    await openByTree('Target')
    await waitTitle('Target')
    await page.locator('.panel--right .dock__tab').nth(1).click()
    await page.waitForSelector(NOTES)
    await page.locator(NOTES).click()
    await page.keyboard.press('Control+KeyA')
    await page.keyboard.press('Delete')
    await page.keyboard.type('a')
    await page.keyboard.press('Tab')
    await page.keyboard.type('b')
    const fails = []
    const typed = await page.evaluate((sel) => ({
      text: document.querySelector(sel).textContent,
      focused: document.activeElement === document.querySelector(sel)
    }), NOTES)
    if (typed.text !== 'a\tb') fails.push(`typed "a Tab b", notes hold ${JSON.stringify(typed.text)}`)
    if (!typed.focused) fails.push('Tab moved the focus out of the notes')
    // Saved, then read back when the chapter is opened again.
    await wait(1200)
    await openByTree('Multi')
    await waitTitle('Multi')
    await openByTree('Target')
    await waitTitle('Target')
    await page.waitForFunction((sel) => document.querySelector(sel)?.textContent.startsWith('a'), NOTES)
    const back = await page.evaluate((sel) => document.querySelector(sel).textContent, NOTES)
    if (back !== 'a\tb') fails.push(`after reopening, notes hold ${JSON.stringify(back)}`)
    // Shift+Tab right after a tab removes it.
    await page.locator(NOTES).click()
    await page.keyboard.press('End')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Shift+Tab')
    const removed = await page.evaluate((sel) => document.querySelector(sel).textContent, NOTES)
    if (removed !== 'ab') fails.push(`Shift+Tab after the tab left ${JSON.stringify(removed)}`)
    return { fails }
  })
}

// ----------------------------------------------------------------- chat --

/** Only the chapters picked by hand reach the model, and the pick is stored. */
async function chatContextCases(mode) {
  const row = (title) => page.locator('.assist__row', { has: page.getByText(title, { exact: true }) })
  const openPicker = async () => {
    await page.locator('.panel--right .dock__tab').first().click()
    await page.locator('button.chat__chip').click()
    await page.waitForSelector('.assist__tree')
  }
  /** Send a message; the system prompt the model would have received. */
  const ask = async () => {
    await app.evaluate(() => (globalThis.__asked = null))
    await page.fill('.chat__input', 'q')
    await page.keyboard.press('Enter')
    for (let i = 0; i < 50; i++) {
      const got = await app.evaluate(() => globalThis.__asked)
      if (got) {
        await page.waitForSelector('.chat__send:not(.is-stop)')
        return got
      }
      await wait(100)
    }
    throw new Error('no request reached the model')
  }

  await runCase(mode, 'chat-context', async () => {
    const fails = []
    // The model is faked in the main process: no network.
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('ai:chat')
      ipcMain.handle('ai:chat', (e, requestId, messages) => {
        globalThis.__asked = messages[0].content
        e.sender.send('ai:stream', { type: 'done', requestId })
        return ''
      })
      globalThis.__summarized = []
      ipcMain.removeHandler('ai:improve')
      ipcMain.handle('ai:improve', (_e, _id, text) => {
        globalThis.__summarized.push(text)
        return `SUMMARY${globalThis.__summarized.length}`
      })
    })
    await page.evaluate(async () => {
      const s = await window.api.settings.get()
      const profile = { id: 'a', name: 'Fake', kind: 'openai', baseUrl: 'http://localhost:1/v1', model: 'm' }
      await window.api.settings.set({ ...s, ai: { ...s.ai, activeProfileId: 'a', profiles: [profile] } })
    })
    await page.reload()
    await page.waitForSelector('.tree__label')
    await openByTree('Target')
    await waitTitle('Target')

    await page.locator('.panel--right .dock__tab').first().click()
    let sent = await ask()
    if (!sent.includes('Начало середина')) fails.push('the open chapter is not sent')
    if (sent.includes('Other chapter')) fails.push('other chapters are sent with nothing picked')

    await openPicker()
    await row('AiDoc').locator('input').check()
    await row('Multi').locator('input').check()
    await page.keyboard.press('Escape')
    if (await page.locator('.assist__tree').count()) fails.push('Escape did not close the dialog')
    sent = await ask()
    if (!sent.includes('Мама мыла раму') || !sent.includes('Второй абзац')) fails.push('a picked chapter is not sent in full')
    if (sent.includes('булок') || sent.includes('кот и Кот')) fails.push('a chapter that is not picked is sent')

    // Summaries: made for the picked chapters only.
    await openPicker()
    await page.locator('.assist__mode').nth(1).click()
    await page.keyboard.press('Escape')
    sent = await ask()
    if (!/only their titles[^\n]*\n- Multi\n- AiDoc/.test(sent)) fails.push('chapters without a summary are not named as unseen')
    await openPicker()
    await page.locator('.assist__main .settings__minor-btn').click()
    await page.waitForFunction(() => [...document.querySelectorAll('.assist__summary-text')].filter((e) => e.textContent.startsWith('SUMMARY')).length === 2)
    const summarized = await app.evaluate(() => globalThis.__summarized.length)
    if (summarized !== 2) fails.push(`${summarized} chapters summarized, 2 picked`)
    await page.keyboard.press('Escape')
    sent = await ask()
    if (!sent.includes('SUMMARY1') || !sent.includes('SUMMARY2')) fails.push('summaries are not sent')
    if (sent.includes('Мама мыла раму')) fails.push('the full text is sent in summaries mode')

    // Another work of the project: its own chapters and instructions, and the
    // general instructions in both.
    const typeInstructions = async (n, text) => {
      await page.locator('.chat__instr').click()
      await page.locator('.assist__text').nth(n).fill(text)
      await page.keyboard.press('Escape')
    }
    await typeInstructions(0, 'ROOTONLY')
    await typeInstructions(1, 'FORALL')
    await page.locator('.tree__label', { hasText: /^BookChapter$/ }).click()
    await page.waitForFunction(() => document.querySelector('.editor__doc-title')?.textContent === 'BookChapter')
    if (await page.locator('.chat__chip-count').count()) fails.push('chapters picked for one work show in another')
    await typeInstructions(0, 'BOOKONLY')
    sent = await ask()
    if (!sent.includes('BOOKONLY') || !sent.includes('FORALL')) fails.push('instructions are not sent')
    if (sent.includes('ROOTONLY') || sent.includes('SUMMARY')) fails.push('context of another work is sent')
    await openByTree('Target')
    await waitTitle('Target')
    sent = await ask()
    if (!sent.includes('ROOTONLY') || !sent.includes('FORALL') || !sent.includes('SUMMARY1')) fails.push('context of the first work is lost')
    if (sent.includes('BOOKONLY')) fails.push('instructions of another work are sent')

    // Each work has its own conversation, and a reply goes on into its own
    // while another work, or the notes, are open.
    const openBook = async () => {
      await page.locator('.tree__label', { hasText: /^BookChapter$/ }).click()
      await page.waitForFunction(() => document.querySelector('.chat__context-title')?.textContent.endsWith('Book'))
    }
    const chatText = () => page.locator('.chat__messages').innerText()
    const say = async (text) => {
      await page.fill('.chat__input', text)
      await page.keyboard.press('Enter')
      await page.waitForSelector('.chat__send.is-stop')
    }
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('ai:chat')
      globalThis.__open = []
      ipcMain.handle('ai:chat', (e, requestId, messages) => {
        globalThis.__history = messages.slice(1).map((m) => m.content)
        return new Promise((resolve) => {
          globalThis.__open.push((text) => {
            e.sender.send('ai:stream', { type: 'delta', requestId, text })
            e.sender.send('ai:stream', { type: 'done', requestId })
            resolve('')
          })
        })
      })
    })
    await say('TOROOT')
    await page.fill('.chat__input', 'DRAFT')
    await openBook()
    await wait(300)
    if ((await chatText()).includes('TOROOT')) fails.push('the conversation of another work is shown')
    if (await page.inputValue('.chat__input')) fails.push('unsent text was carried over to another work')
    await say('TOBOOK')
    await page.locator('.panel--right .dock__tab').nth(1).click()
    await page.waitForFunction(() => !document.querySelector('.chat'))
    const history = await app.evaluate(() => globalThis.__history)
    if (history.includes('TOROOT')) fails.push('the history of another work is sent to the model')
    await app.evaluate(() => {
      globalThis.__open[0]('REPLYROOT')
      globalThis.__open[1]('REPLYBOOK')
    })
    await wait(500)
    await page.locator('.panel--right .dock__tab').first().click()
    await page.waitForSelector('.chat__send:not(.is-stop)')
    await wait(300)
    let shown = await chatText()
    if (!shown.includes('REPLYBOOK') || shown.includes('REPLYROOT')) fails.push('a reply received with the notes open is lost or misplaced')
    await openByTree('Target')
    await waitTitle('Target')
    await wait(300)
    shown = await chatText()
    if (!shown.includes('REPLYROOT') || shown.includes('BOOK')) fails.push('a reply received in another work is lost or misplaced')
    if ((await page.inputValue('.chat__input')) !== 'DRAFT') fails.push('unsent text is lost on return')
    // Clearing one conversation leaves the other.
    await page.locator('.chat__icon-btn').first().click()
    await openBook()
    await wait(300)
    if (!(await chatText()).includes('REPLYBOOK')) fails.push('clearing one conversation cleared another')
    await openByTree('Target')
    await waitTitle('Target')
    await wait(300)
    if ((await chatText()).includes('REPLYROOT')) fails.push('a cleared conversation came back')

    // Restoring a backup brings the instructions back, on screen as well.
    await typeInstructions(0, 'INBACKUP')
    await page.evaluate(() => new Promise((r) => setTimeout(r, 700)))
    await page.keyboard.press('Control+KeyP')
    await page.fill('.palette__input', 'Backups')
    await wait(150)
    await page.keyboard.press('Enter')
    await page.locator('.backups__snapshot').click()
    await page.waitForSelector('.backups__item')
    await page.waitForSelector('.backups__snapshot:not(:disabled)')
    await page.keyboard.press('Escape')
    await typeInstructions(0, 'AFTERBACKUP')
    await page.keyboard.press('Control+KeyP')
    await page.fill('.palette__input', 'Backups')
    await wait(150)
    await page.keyboard.press('Enter')
    await page.locator('.backups__item').first().locator('.backups__btn').first().click()
    await page.locator('.modal__btn--primary').click()
    await page.waitForSelector('.backups__backdrop', { state: 'detached' })
    await openByTree('Target')
    await waitTitle('Target')
    await page.locator('.chat__instr:not(:disabled)').click()
    const restored = await page.locator('.assist__text').first().inputValue()
    if (restored !== 'INBACKUP') fails.push(`instructions after restoring a backup: ${JSON.stringify(restored)}`)
    await page.keyboard.press('Escape')

    // Typed and reloaded at once: the last words are saved all the same.
    await typeInstructions(0, 'ROOTONLY LAST')
    await page.locator('.panel--right .dock__tab').nth(1).click()
    await page.locator('.panel--right .dock__tab').first().click()
    await page.locator('.chat__instr:not(:disabled)').click()
    const kept = await page.locator('.assist__text').first().inputValue()
    if (kept !== 'ROOTONLY LAST') fails.push(`instructions after reopening the panel: ${JSON.stringify(kept)}`)
    await page.keyboard.press('Escape')

    // The pick is still there after a restart of the window.
    await page.reload()
    await page.waitForSelector('.tree__label')
    await page.locator('.panel--right .dock__tab').first().click()
    await page.waitForFunction(() => document.querySelector('.chat__chip-count')?.textContent === '2', null, { timeout: 5000 })
    return { fails }
  })
}

// ----------------------------------------------------------------- dock --

/** Side panels: tabs as before, and a panel put below or above another one. */
async function dockCases(mode) {
  const layout = () =>
    page.evaluate(() => {
      const side = (name) =>
        [...document.querySelectorAll(`.panel--${name} .dock__group`)]
          .map((g) => [...g.querySelectorAll('.dock__tab')].map((t) => t.textContent).join('+'))
          .join(' / ')
      return `${side('left')} | ${side('right')}`
    })
  const drag = async (title, group, at) => {
    const body = page.locator(`${group} .dock__body`)
    const box = await body.boundingBox()
    await page
      .locator('.dock__tab', { hasText: new RegExp(`^${title}$`) })
      .dragTo(body, { targetPosition: { x: box.width / 2, y: box.height * at } })
    await wait(200)
  }
  // The project tree stays where it was scrolled to.
  await runCase(mode, 'tree-scroll', async () => {
    const fails = []
    const body = page.locator('.tree__body')
    // The test project is short: make the list lower than its rows.
    await page.addStyleTag({ content: '.tree__body { flex: 0 0 60px !important }' })
    await body.evaluate((el) => (el.scrollTop = 40))
    await wait(100)
    const check = async (what) => {
      await wait(200)
      const top = await body.evaluate((el) => Math.round(el.scrollTop))
      if (top !== 40) fails.push(`${what}: ${top}, expected 40`)
    }
    const tabs = page.locator('.panel--left .dock__tab')
    await tabs.nth(1).click()
    await wait(150)
    await tabs.first().click()
    await check('after another tab')
    const side = page.locator('.toolbar__icon-toggle').first()
    await side.click()
    await wait(150)
    await side.click()
    await check('after the side was hidden')
    await page.evaluate(() => [...document.querySelectorAll('style')].at(-1).remove())
    return { fails }
  })

  await runCase(mode, 'dock-stack', async () => {
    const fails = []
    const expect = async (want, what) => {
      const got = await layout()
      if (got !== want) fails.push(`${what}: ${got}, expected ${want}`)
    }
    await expect('Contents+Search | Assistant+Notes', 'the default')
    await drag('Assistant', '.panel--left', 0.85)
    await expect('Contents+Search / Assistant | Notes', 'dropped at the bottom')
    const both = await page.evaluate(() => !!document.querySelector('.panel--left .tree__label') && !!document.querySelector('.panel--left .chat'))
    if (!both) fails.push('the tree and the assistant are not shown together')
    // The divider changes the heights, not beyond the least one.
    const heights = () => page.evaluate(() => [...document.querySelectorAll('.panel--left .dock__group')].map((g) => Math.round(g.getBoundingClientRect().height)))
    const [h0] = await heights()
    const grip = await page.locator('.dock__divider').boundingBox()
    const x = grip.x + grip.width / 2
    await page.mouse.move(x, grip.y)
    await page.mouse.down()
    await page.mouse.move(x, grip.y - 100, { steps: 5 })
    await wait(100)
    const [h1] = await heights()
    if (Math.abs(h0 - 100 - h1) > 3) fails.push(`the divider moved by ${h0 - h1}px, the pointer by 100`)
    await page.mouse.move(x, 5, { steps: 5 })
    await page.mouse.up()
    const [h2] = await heights()
    if (h2 < 118) fails.push(`the upper group was squeezed to ${h2}px`)
    // Kept after a restart, with the heights.
    await page.reload()
    await page.waitForSelector('.tree__label')
    await expect('Contents+Search / Assistant | Notes', 'after a restart')
    const [h3] = await heights()
    if (Math.abs(h3 - h2) > 2) fails.push(`heights after a restart: ${h2} → ${h3}`)
    // The middle adds a tab; a tab of the same group can be put above it.
    await drag('Notes', '.panel--left .dock__group:last-child', 0.5)
    await expect('Contents+Search / Assistant+Notes | ', 'dropped in the middle')
    await drag('Search', '.panel--left .dock__group:first-child', 0.1)
    await expect('Search / Contents / Assistant+Notes | ', 'dropped at the top of its own group')
    // The groups that stay fill the side, whatever shares the others left.
    const filled = () => page.evaluate(() => {
      const last = [...document.querySelectorAll('.panel--left .dock__group')].pop().getBoundingClientRect()
      return Math.round(document.querySelector('.panel--left .trash').getBoundingClientRect().top - last.bottom)
    })
    await drag('Search', '.panel--left .dock__group:last-child', 0.5)
    if ((await filled()) > 1) fails.push(`${await filled()}px of the side are empty below two groups`)
    await drag('Contents', '.panel--left .dock__group:last-child', 0.5)
    if ((await page.locator('.panel--left .dock__group').count()) !== 1) fails.push('one group is left')
    if ((await filled()) > 1) fails.push(`${await filled()}px of the side are empty below the only group`)
    return { fails }
  })
}

// ------------------------------------------------------- typing format --

/**
 * Backspace takes back a typographic replacement: the characters return in
 * the format they were typed in, whatever stands before them. `B` is Ctrl+B,
 * `<` is Backspace; in the expected text [bold] is in brackets.
 */
const TYPING = {
  'quote-after-bold-space': ['BЖо B"<а', '[Жо ]"а'],
  'quote-after-bold-word': ['BЖоB"<а', '[Жо]"а'],
  'quote-deleted-whole': ['BЖо B"<<а', '[Жо ]а'],
  'bold-quote-after-plain': ['Жо B"<а', 'Жо ["а]'],
  'quote-inside-bold': ['BЖо "а"<б', '[Жо «а"б]'],
  'dash-after-bold': ['BЖоB--<а', '[Жо]--а'],
  'ellipsis-after-bold': ['BЖоB...<а', '[Жо]...а'],
  'bold-on-inside-dash': ['Жо-B-а', 'Жо—[а]'],
  'letter-after-bold': ['BЖоBа<б', '[Жо]б'],
  // By the script of the text; the interface of the tests is English.
  'english-quotes': [`Don't say "hi" or 'no'.`, 'Don’t say “hi” or ‘no’.'],
  'russian-quotes': [`Он сказал "да".`, 'Он сказал «да».'],
  'dash-is-no-list': ['- a', '- A'],
  // Nothing before the first quote tells the language: set right by the second.
  'quote-before-russian': [`"Да" и "нет"`, '«Да» и «нет»'],
  'dialogue-question': [`"Really?" she asked. "Stop!" he cried.`, '“Really?” she asked. “Stop!” he cried.'],
  'russian-second-dash': ['- Привет, - сказал он.', '— Привет, — сказал он.'],
  'quote-after-dash': [`Left--"Now!"`, 'Left—“Now!”'],
  'quote-after-apostrophe': [`L'"ami" a`, 'L’“ami” a'],
  'closing-after-dash': [`"Wait--" he`, '“Wait—” he'],
  'scene-of-dashes': ['---', '---'],
  'scene-of-stars': ['* * *', '* * *'],
  'address-stays-small': ['http://a. www.b', 'http://a. www.b']
}

/** Paragraphs as in a printed book, and the button of the scene break. */
async function lookCases(mode) {
  await runCase(mode, 'paragraphs-and-scene-break', async () => {
    const fails = []
    await page.evaluate(() => document.querySelector('.ProseMirror').editor.commands.setContent('<p>one</p><p>two</p><p style="text-align: center">three</p>'))
    const look = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('.ProseMirror > p')].map((p) => [parseFloat(getComputedStyle(p).textIndent) > 0, parseFloat(getComputedStyle(p).marginTop) > 0])
      )
    const toggle = async () => {
      await page.locator('.fmt__view').click()
      await page.locator('.appearance .switch').nth(0).click()
      await page.locator('.appearance .switch').nth(1).click()
      await page.keyboard.press('Escape')
      await wait(200)
    }
    const want = (got, w, what) => JSON.stringify(got) === JSON.stringify(w) || fails.push(`${what}: ${JSON.stringify(got)}`)
    want(await look(), [[false, false], [false, false], [false, false]], 'at first')
    await toggle()
    want(await look(), [[true, false], [true, true], [false, true]], 'both')
    await toggle()
    want(await look(), [[false, false], [false, false], [false, false]], 'turned back')
    await page.evaluate(() => document.querySelector('.ProseMirror').editor.commands.focus('end'))
    // In a narrow window the button is in the menu of those that do not fit.
    const button = page.locator('.fmt__btn[title="Scene break"]')
    if (!(await button.count())) await page.locator('.fmt__btn[title="More formatting"]').click()
    await button.click()
    await page.evaluate(() => document.querySelector('.ProseMirror').focus())
    await page.keyboard.type('Next')
    want(await page.evaluate(() => [...document.querySelectorAll('.ProseMirror > *')].slice(-2).map((e) => e.nodeName + e.textContent)), ['HR', 'PNext'], 'after the button')
    await page.evaluate(() => document.querySelector('.ProseMirror').editor.commands.clearContent())
    return { fails }
  })
}

/** Accept all: one step of Undo, after which the edits can be decided on again. */
async function reviewCases(mode) {
  await openByTree('E2')
  await waitTitle('E2')
  await runCase(mode, 'accept-all-undone', async () => {
    const fails = []
    const text = () => page.evaluate(() => document.querySelector('.ProseMirror').editor.getText())
    await page.evaluate(() => {
      const ed = document.querySelector('.ProseMirror').editor
      const edit = (sid, was, now) => [
        { type: 'text', text: was, marks: [{ type: 'deletion', attrs: { sid } }] },
        { type: 'text', text: now, marks: [{ type: 'insertion', attrs: { sid } }] },
        { type: 'text', text: ' ' }
      ]
      ed.commands.setContent(
        { type: 'doc', content: [{ type: 'paragraph', content: [...edit('a', 'one', 'two'), ...edit('b', 'red', 'blue'), ...edit('c', 'old', 'new')] }] },
        { emitUpdate: true }
      )
    })
    const items = page.locator('.sg-review__item')
    await page.waitForFunction(() => document.querySelectorAll('.sg-review__item').length === 3).catch(() => fails.push('the edits are not listed'))
    await wait(700)
    await page.locator('.sg-review__accept-all').click()
    if ((await text()).trim() !== 'two blue new') fails.push(`accepted: ${await text()}`)
    await page.locator('.ProseMirror').click()
    await page.keyboard.press('Control+KeyZ')
    if ((await text()).trim() !== 'onetwo redblue oldnew') fails.push(`after one Undo: ${await text()}`)
    await wait(600)
    if ((await items.count()) !== 3) fails.push(`${await items.count()} edits listed after Undo`)
    return { fails }
  })
}

async function typingCases(mode) {
  await openByTree('E1')
  await waitTitle('E1')
  await page.click('.ProseMirror')
  await page.waitForFunction(() => document.querySelector('.ProseMirror').editor.view.hasFocus())
  for (const [name, [keys, want]] of Object.entries(TYPING)) {
    await runCase(mode, `typing-${name}`, async () => {
      await page.evaluate(() => {
        const ed = document.querySelector('.ProseMirror').editor
        ed.commands.clearContent()
        // No format left from the case before.
        ed.view.dispatch(ed.state.tr.setStoredMarks([]))
      })
      for (const k of keys) {
        if (k === 'B') await page.keyboard.press('Control+KeyB')
        else if (k === '<') await page.keyboard.press('Backspace')
        else await page.keyboard.type(k)
      }
      const got = await page.evaluate(() => {
        const ed = document.querySelector('.ProseMirror').editor
        let out = ''
        ed.state.doc.descendants((n) => {
          if (n.isText) out += n.marks.some((m) => m.type.name === 'bold') ? `[${n.text}]` : n.text
        })
        ed.commands.clearContent()
        return out
      })
      return { fails: got === want ? [] : [`${keys} gave ${got}, not ${want}`] }
    })
  }
}

/** The find bar of a chapter: where the cursor goes, and what is found next. */
async function findCases(mode) {
  const field = page.locator('.find__input').first()
  const count = page.locator('.find__count')
  const inField = () => field.evaluate((el) => el === document.activeElement)
  const selected = () =>
    page.evaluate(() => {
      const { state } = document.querySelector('.ProseMirror').editor
      return [state.selection.from, state.doc.textBetween(state.selection.from, state.selection.to)]
    })
  const text = () => page.evaluate(() => document.querySelector('.ProseMirror').textContent)
  const cursor = (pos) =>
    page.evaluate((p) => {
      const { editor } = document.querySelector('.ProseMirror')
      editor.commands.setTextSelection(p)
      editor.view.focus()
    }, pos)
  const undo = () => page.evaluate(() => document.querySelector('.ProseMirror').editor.commands.undo())

  await runCase(mode, 'find-bar', async () => {
    const fails = []
    const eq = (a, b, what) => JSON.stringify(a) !== JSON.stringify(b) && fails.push(`${what}: ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`)
    await openByTree('FindDoc')
    await page.waitForFunction(() => document.querySelector('.ProseMirror')?.textContent.startsWith('кот и'))
    // "кот и Кот и КОТ." starts at 1: the words are at 1, 7 and 13, and one at 23.
    await cursor(5)
    await page.keyboard.press('Control+KeyF')
    await page.keyboard.type('кот')
    eq([await count.textContent(), await selected()], ['2 of 4', [7, 'Кот']], 'found from the cursor on')
    await page.keyboard.press('Enter')
    eq(await count.textContent(), '3 of 4', 'Enter')
    // The bug this was made for: the bar is open and the cursor is in the text.
    await page.click('.ProseMirror')
    await page.keyboard.press('Control+KeyF')
    eq(await inField(), true, 'Ctrl+F goes back to the field')
    await page.keyboard.type('кот')
    eq(await field.inputValue(), 'кот', 'the query was selected')
    await cursor(8)
    await page.keyboard.press('F3')
    eq((await selected())[0], 13, 'F3 goes on from the cursor')
    await page.keyboard.press('Shift+F3')
    eq((await selected())[0], 7, 'Shift+F3 goes back')
    await page.keyboard.press('Escape')
    eq(await page.locator('.find').count(), 0, 'Escape in the text closes the bar')
    eq([await selected(), (await state()).focused], [[7, 'Кот'], true], 'the cursor stays at what was found')
    eq(await page.locator('.pm-search').count(), 0, 'no marks are left')
    // Opened again: the last query is there, the cursor is not moved.
    await cursor(4)
    await page.keyboard.press('Control+KeyF')
    await wait(150)
    eq([await field.inputValue(), (await selected())[0]], ['кот', 4], 'the last query is kept')
    await page.keyboard.press('Escape')
    // The selected word is what is looked for.
    await cursor({ from: 19, to: 22 })
    const [, word] = await selected()
    await page.keyboard.press('Control+KeyF')
    await wait(150)
    eq(await field.inputValue(), word, 'the selected word')
    await page.keyboard.type('и')
    eq(await field.inputValue(), 'и', 'typed over the selected word')
    // What is not in the chapter at all.
    await field.fill('еще')
    eq(await count.textContent(), '1 of 1', '"е" finds "ё"')
    await page.locator('.find__case').click()
    eq(await page.locator('.find__none [role=status], .find__none[role=status]').textContent(), 'No matches', 'not when exact')
    await page.locator('.find__case').click()
    await field.fill('газету')
    await page.locator('.find__done .find__btn').click()
    await page.waitForSelector('.psearch__hit')
    eq([await page.locator('.psearch__input').inputValue(), await page.locator('.psearch__hit mark').allTextContents()], ['газету', ['газету']], 'all chapters')
    await page.locator('.panel--left .dock__tab').first().click()
    // Whole words.
    await field.fill('ко')
    eq(await count.textContent(), '4 of 4', 'parts of words')
    await page.locator('.find__word').click()
    eq(await page.locator('.find__none [role=status], .find__none[role=status]').textContent(), 'No matches', 'whole words only')
    eq(await inField(), true, 'a button leaves the cursor in the field')
    await field.fill('кот')
    await page.locator('.find__case').click()
    eq((await count.textContent()).endsWith('of 2'), true, 'match case')
    await page.locator('.find__case').click()
    await page.locator('.find__word').click()
    // Replacing goes on to the next, also when the new word holds the old one.
    await cursor(1)
    await page.keyboard.press('Control+KeyH')
    await page.locator('.find__input').nth(1).fill('котик')
    const before = await text()
    const one = page.locator('.find__btn').first()
    await one.click()
    eq(await text(), before, 'the first press only goes to the match')
    await one.click()
    await one.click()
    eq(await text(), before.replace('кот', 'котик').replace('Кот', 'котик'), 'two replaced, one after another')
    eq((await selected())[1], 'КОТ', 'and on to the third')
    await page.locator('.find__btn').nth(1).click()
    eq(await page.locator('.find__done').textContent(), 'Replaced: 4Undo (Ctrl+Z)', 'all replaced')
    const replacedAll = await text()
    await page.locator('.find__done .find__btn').click()
    eq((await text()).includes('КОТ'), true, 'all of them back by the button')
    await page.locator('.find__btn').nth(1).click()
    eq(await text(), replacedAll, 'replaced again')
    await field.focus()
    await page.keyboard.press('Control+KeyZ')
    eq((await text()).includes('КОТ'), true, 'back by the keys, from the field')
    while ((await text()) !== before && (await undo()));
    eq(await text(), before, 'undone')
    // Another chapter in the pane is searched as well.
    await field.fill('абзац')
    await openByTree('Multi')
    await waitTitle('Multi')
    await wait(200)
    eq(/ of [1-9]/.test(await count.textContent()), true, 'another chapter')
    await openByTree('Long')
    await waitTitle('Long')
    await wait(400)
    await field.fill('абзац 30')
    await page.keyboard.press('Enter')
    await wait(250)
    const seen = await page.evaluate(() => {
      const [a, b] = ['.pm-search--current', '.editor__scroll'].map((s) => document.querySelector(s).getBoundingClientRect())
      return a.top > b.top && a.bottom < b.bottom
    })
    if (!seen) fails.push('a match far away is not brought into view at once')
    await field.fill('абзац')
    await wait(300)
    const marks = await page.locator('.scroll-marks i').count()
    if (marks < 5) fails.push(`marks at the scrollbar: ${marks}`)
    await page.keyboard.press('Control+KeyF')
    await page.keyboard.press('Escape')
    eq(await page.locator('.scroll-marks').count(), 0, 'no marks at the scrollbar')
    return { fails }
  })
}

/** What the assistant can do from the chat: edits, proofreading, a card, a file. */
async function chatActionCases(mode) {
  const EXPORTS = path.join(WORK, 'chat-exports')
  /** The conversation starts anew, and the model answers with this. */
  const answer = async (reply) => {
    await app.evaluate((_, reply) => (globalThis.__reply = reply), reply)
    const clear = page.locator('.chat__icon-btn').first()
    if (await clear.isEnabled()) await clear.click()
    await page.fill('.chat__input', 'q')
    await page.keyboard.press('Enter')
    await page.waitForSelector('.chat__msg--assistant')
    await page.waitForSelector('.chat__send:not(.is-stop)')
    await wait(300)
  }
  const block = (action) => '```leditor\n' + JSON.stringify(action) + '\n```'
  const act = page.locator('.act')
  const button = act.locator('.act__buttons button')
  const marked = () => page.evaluate(() => ['del', 'ins'].map((m) => [...document.querySelectorAll(`.ProseMirror ${m}`)].map((e) => e.textContent)))
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const text = () => page.evaluate(() => document.querySelector('.ProseMirror').textContent)
  const setUp = async () => {
    fs.mkdirSync(EXPORTS, { recursive: true })
    await app.evaluate(({ ipcMain, dialog }, dir) => {
      ipcMain.removeHandler('ai:chat')
      ipcMain.handle('ai:chat', async (e, requestId, messages) => {
        globalThis.__sent = messages
        // In pieces, as a model sends it: the block must not flash by.
        for (let i = 0; i < globalThis.__reply.length; i += 9) {
          e.sender.send('ai:stream', { type: 'delta', requestId, text: globalThis.__reply.slice(i, i + 9) })
          await new Promise((r) => setTimeout(r, 5))
        }
        e.sender.send('ai:stream', { type: 'done', requestId })
        return ''
      })
      ipcMain.removeHandler('ai:grammar')
      ipcMain.handle('ai:grammar', (_e, _id, text) => {
        globalThis.__checked = text
        return globalThis.__mistakes
      })
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
    }, EXPORTS)
    await page.evaluate(async () => {
      const s = await window.api.settings.get()
      const profile = { id: 'a', name: 'Fake', kind: 'openai', baseUrl: 'http://localhost:1/v1', model: 'm' }
      await window.api.settings.set({ ...s, ai: { ...s.ai, activeProfileId: 'a', profiles: [profile] } })
    })
    await page.reload()
    await page.waitForSelector('.tree__label')
    await openByTree('AiDoc')
    await page.waitForFunction(() => document.querySelector('.ProseMirror')?.textContent.startsWith('Мама'))
    await page.locator('.panel--right .dock__tab').first().click()
    await page.waitForSelector('.chat__input')
  }

  await runCase(mode, 'chat-reply-link', async () => {
    const fails = []
    await setUp()
    const address = 'https://example.com/?words=of+the+book'
    await app.evaluate(({ shell }) => {
      globalThis.__opened = []
      shell.openExternal = async (url) => void globalThis.__opened.push(url)
    })
    const opened = () => app.evaluate(() => globalThis.__opened)
    await answer(`See [the rules](${address}). ![a cat](https://example.com/cat.png)`)
    const reply = page.locator('.chat__msg--assistant').last()
    if (await reply.locator('img').count()) fails.push('a picture of the reply is loaded')
    await reply.locator('a').click()
    const dialog = page.locator('.modal__message')
    if ((await dialog.innerText()) !== address) fails.push(`the dialog shows ${await dialog.innerText()}`)
    if ((await opened()).length) fails.push('opened without asking')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    await reply.locator('a').click()
    await page.locator('.modal button').last().click()
    await wait(300)
    if (!same(await opened(), [address])) fails.push(`opened ${await opened()}`)
    return { fails }
  })

  await runCase(mode, 'chat-table', async () => {
    const fails = []
    await setUp()
    await page.evaluate(() => {
      window.__bars = ''
      new MutationObserver(() => {
        const t = document.querySelector('.chat__messages')?.innerText ?? ''
        if (/\|/.test(t)) window.__bars = t
      }).observe(document.querySelector('.chat'), { subtree: true, childList: true, characterData: true })
    })
    await answer('Есть расхождения:\n\n| Библия | Текст |\n|---|---|\n| Орден Пламенеющего Сердца | Орден **Пламенного** Сердца |\n| Семена | Ростки |\n\nВот и всё.')
    const table = page.locator('.chat__table table')
    await page.waitForSelector('.chat__md.is-writing', { state: 'detached' })
    const cells = await table.locator('th, td').allTextContents()
    if (!same(cells, ['Библия', 'Текст', 'Орден Пламенеющего Сердца', 'Орден Пламенного Сердца', 'Семена', 'Ростки'])) fails.push(`cells: ${cells}`)
    const bars = await page.evaluate(() => window.__bars)
    if (bars) fails.push(`the markup was seen: ${bars}`)
    return { fails }
  })

  await runCase(mode, 'chat-action-spaces', async () => {
    const fails = []
    await setUp()
    await page.evaluate(() => {
      const ed = document.querySelector('.ProseMirror').editor
      ed.commands.setContent({ type: 'doc', content: ['  Мама мыла  раму. ', 'Кот , спал.'].map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })) })
    })
    const paragraphs = () => page.evaluate(() => document.querySelector('.ProseMirror').editor.getJSON().content.map((p) => p.content.map((t) => t.text).join('')))
    const before = await paragraphs()
    await answer(`Уберу лишние пробелы.\n\n${block({ do: 'spaces' })}`)
    const [del, ins] = await marked()
    if (!same(del, [' ', ' ', ' ']) || ins.length) fails.push(`suggested: ${JSON.stringify([del, ins])}`)
    const list = await page.locator('.sg-review__around').allTextContents()
    if (!list[0]?.startsWith('Мама мыла  раму')) fails.push(`the list shows ${JSON.stringify(list)}`)
    if ((await page.locator('.ProseMirror .sg-space').count()) !== 3) fails.push('extra spaces are not marked in the text')
    await page.screenshot({ path: path.join(WORK, 'spaces.png') })
    await page.locator('.sg-review__reject').first().click()
    await page.locator('.sg-review__accept-all').click()
    const after = await paragraphs()
    if (!same(after, ['  Мама мыла  раму.', 'Кот, спал.'])) fails.push(`${JSON.stringify(before)} became ${JSON.stringify(after)}`)

    // A check of the chapter: the model quotes one space where there are two.
    await app.evaluate(() => void (globalThis.__mistakes = [{ original: 'мыла раму', suggestion: 'мыла рамы', reason: '' }]))
    await answer(`Проверю.\n\n${block({ do: 'proofread' })}`)
    await wait(200)
    const sent = await app.evaluate(() => globalThis.__checked)
    if (sent !== '  Мама мыла  раму.\nКот, спал.') fails.push(`checked: ${JSON.stringify(sent)}`)
    if (!same(await marked(), [['мыла  раму'], ['мыла рамы']])) fails.push(`edits of the check: ${JSON.stringify(await marked())}`)
    // Checked again while they wait: the text as it was, not both at once.
    await answer(`Ещё раз.\n\n${block({ do: 'proofread' })}`)
    await wait(200)
    const again = await app.evaluate(() => globalThis.__checked)
    if (again !== sent) fails.push(`checked again: ${JSON.stringify(again)}`)
    // The chapter as it was, for the cases after this one.
    await page.evaluate(() => document.querySelector('.ProseMirror').editor.commands.setContent('<p>Мама мыла раму. Папа читал газету. Кот спал.</p>', { emitUpdate: true }))
    await wait(1200)
    return { fails }
  })

  await runCase(mode, 'chat-action-edits', async () => {
    const fails = []
    await setUp()
    // Formatting inside the words that are changed must survive a rejection.
    await page.evaluate(() => {
      const ed = document.querySelector('.ProseMirror').editor
      ed.chain().setTextSelection({ from: 6, to: 10 }).toggleBold().setTextSelection(1).run()
    })
    const before = await page.evaluate(() => JSON.stringify(document.querySelector('.ProseMirror').editor.getJSON()))
    // The raw block must not show at any moment.
    await page.evaluate(() => {
      window.__leak = ''
      new MutationObserver(() => {
        const t = document.querySelector('.chat__messages')?.innerText ?? ''
        if (/leditor|"do"|original/.test(t)) window.__leak = t
      }).observe(document.querySelector('.chat'), { subtree: true, childList: true, characterData: true })
    })
    const edits = [
      { original: 'Мама мыла раму', suggestion: 'Мама вымыла окно', reason: 'стиль' },
      { original: 'Кот спал', suggestion: 'Кот дремал', reason: '' },
      { original: 'Чего нет в главе', suggestion: 'Чего нет в книге', reason: '' },
      // Written anew, not corrected: must not reach the text.
      { original: 'Папа читал газету', suggestion: 'Отец, вздыхая, листал свежие новости', reason: '' }
    ]
    await answer(`Вот правки.\n\n${block({ do: 'edit', edits })}`)
    const leak = await page.evaluate(() => window.__leak)
    if (leak) fails.push(`the block was seen: ${leak.slice(0, 80)}`)
    const system = await app.evaluate(() => globalThis.__sent[0].content)
    if (!system.includes('"do":"edit"')) fails.push('the model is not told that it can edit')
    if (!system.trim().includes('You do not rewrite')) fails.push('the model is not told to leave the style alone')
    let [del, ins] = await marked()
    if (!same(ins, ['Мама вымыла окно', 'Кот дремал'])) fails.push(`suggested: ${JSON.stringify(ins)}`)
    if (del.join('') !== 'Мама мыла рамуКот спал') fails.push(`struck through: ${JSON.stringify(del)}`)
    const card = await act.innerText()
    if (!/: 2$/m.test(card) || (card.match(/: 1$/gm) ?? []).length !== 2) fails.push(`the card says: ${card}`)
    if (await button.count()) fails.push('edits that are in the text are offered again')
    await page.locator('.sg-review__reject-all').click()
    await wait(100)
    const after = await page.evaluate(() => JSON.stringify(document.querySelector('.ProseMirror').editor.getJSON()))
    if (after !== before) fails.push(`rejected edits changed the text:\n${before}\n${after}`)

    // The conversation read from disk: no edit comes into the text by itself.
    await page.evaluate(() => new Promise((r) => setTimeout(r, 700)))
    await page.reload()
    await page.waitForSelector('.act')
    await wait(500)
    ;[del, ins] = await marked()
    if (ins.length) fails.push('edits came back after a restart')
    if (!/: 2$/m.test(await act.innerText())) fails.push('what was done is forgotten after a restart')

    // Another chapter is open: nothing is done until asked, then in the right one.
    await openByTree('Target')
    await waitTitle('Target')
    await app.evaluate(({ ipcMain }) => {
      const slow = ipcMain._invokeHandlers.get('ai:chat')
      ipcMain.removeHandler('ai:chat')
      ipcMain.handle('ai:chat', async (...a) => {
        await new Promise((r) => setTimeout(r, 400))
        return slow(...a)
      })
    })
    await app.evaluate((_, reply) => (globalThis.__reply = reply), block({ do: 'edit', edits: [{ original: 'середина', suggestion: 'суть', reason: '' }] }))
    await page.locator('.chat__icon-btn').first().click()
    await page.fill('.chat__input', 'q')
    await page.keyboard.press('Enter')
    await page.waitForSelector('.chat__send.is-stop')
    await openByTree('AiDoc')
    await page.waitForSelector('.chat__send:not(.is-stop)')
    await wait(400)
    if (!(await text()).startsWith('Мама') || (await marked())[1].length) fails.push('edits of another chapter came in by themselves')
    await button.click()
    await waitTitle('Target')
    await wait(200)
    if (!same((await marked())[1], ['суть'])) fails.push(`after the click: ${JSON.stringify(await marked())}`)
    await page.locator('.sg-review__accept-all').click()
    await wait(100)
    if ((await text()) !== 'Начало суть конец.') fails.push(`accepted: ${await text()}`)
    await page.evaluate(() => document.querySelector('.ProseMirror').editor.commands.setContent('<p>Начало середина конец.</p>', true))
    await wait(900)
    return { fails }
  })

  await runCase(mode, 'chat-action-proofread', async () => {
    const fails = []
    await setUp()
    await app.evaluate(() => (globalThis.__mistakes = [{ original: 'Папа читал', suggestion: 'Папа читал,', reason: 'r' }]))
    await answer(`Проверяю.\n${block({ do: 'proofread' })}`)
    const checked = await app.evaluate(() => globalThis.__checked)
    if (!checked?.startsWith('Мама') || !checked.includes('Кот спал')) fails.push(`checked: ${checked}`)
    if (!same((await marked())[1], ['Папа читал,'])) fails.push(`suggested: ${JSON.stringify(await marked())}`)
    await page.locator('.sg-review__reject-all').click()
    await app.evaluate(() => (globalThis.__mistakes = []))
    await answer(block({ do: 'proofread' }))
    if (await page.locator('.editor__ai-error').count()) fails.push('no mistakes is shown as an error')
    if (await button.count()) fails.push('a finished check is offered again')
    // Stopped by the user: what has come of the block is not carried out.
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('ai:chat')
      ipcMain.handle('ai:chat', (e, requestId) => {
        e.sender.send('ai:stream', { type: 'delta', requestId, text: globalThis.__reply })
        return new Promise(() => undefined)
      })
      globalThis.__checked = null
    })
    await page.locator('.chat__icon-btn').first().click()
    await page.fill('.chat__input', 'q')
    await page.keyboard.press('Enter')
    await page.waitForSelector('.chat__send.is-stop')
    await wait(200)
    await page.locator('.chat__send.is-stop').click()
    await page.waitForSelector('.chat__send:not(.is-stop)')
    await wait(300)
    if (await app.evaluate(() => globalThis.__checked)) fails.push('a stopped reply was carried out')
    if (!(await button.count())) fails.push('a stopped reply is not offered')
    return { fails }
  })

  await runCase(mode, 'chat-action-card', async () => {
    const fails = []
    await setUp()
    const cards = () => page.evaluate(async (p) => (await window.api.canvas.loadCards(p)).cards, path.join(WORK, `${mode.name}.bookproj`))
    await answer(`Вот.\n${block({ do: 'card', kind: 'character', name: 'Мама', aliases: ['Мамочка'], fields: { role: 'Моет раму', Age: '40' } })}`)
    if ((await cards()).length) fails.push('a card was made without a click')
    await button.click()
    await wait(800)
    let [card] = await cards()
    if (card?.name !== 'Мама' || card.fields.role !== 'Моет раму' || !card.fields.notes?.includes('40')) fails.push(`made: ${JSON.stringify(card)}`)
    await answer(block({ do: 'card', kind: 'character', name: 'мама', fields: { role: 'моет раму', goal: 'Чистота' } }))
    if ((await act.innerText()).includes('Моет раму')) fails.push('what the card has is offered again')
    await button.click()
    await wait(800)
    const all = await cards()
    ;[card] = all
    if (all.length !== 1 || card.fields.goal !== 'Чистота' || card.fields.role !== 'Моет раму') fails.push(`added to: ${JSON.stringify(all)}`)
    await button.click()
    await page.waitForSelector('.modal, [role="dialog"]')
    const open = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] input')].map((i) => i.value))
    if (!open.includes('Мама')) fails.push(`the window opened shows ${JSON.stringify(open)}`)
    await page.keyboard.press('Escape')
    // The next cases count what is attached to the chat.
    await page.evaluate(async (p) => window.api.canvas.saveCards(p, { ...(await window.api.canvas.loadCards(p)), cards: [] }), path.join(WORK, `${mode.name}.bookproj`))
    await page.reload()
    await page.waitForSelector('.tree__label')
    return { fails }
  })

  await runCase(mode, 'chat-action-export', async () => {
    const fails = []
    await setUp()
    await answer(`Выберите формат и папку.\n${block({ do: 'export', format: 'fb2' })}`)
    if ((await act.locator('.export__format.is-active').innerText()) !== 'FB2') fails.push('the format asked for is not chosen')
    if (await button.isEnabled()) fails.push('export without a folder is possible')
    await act.locator('.act__dir button').click()
    await button.click()
    await page.waitForSelector('.act [role="status"]')
    if (!same(fs.readdirSync(EXPORTS), ['AiDoc.fb2'])) fails.push(`files: ${fs.readdirSync(EXPORTS)}`)
    // Another chapter by its name; the folder is remembered.
    await answer(block({ do: 'export', format: null, chapter: 'multi' }))
    if ((await act.locator('select option:checked').innerText()) !== 'Multi') fails.push('the chapter named is not chosen')
    await act.locator('.export__format').nth(1).click()
    await button.click()
    await page.waitForSelector('.act [role="status"]')
    if (!fs.readdirSync(EXPORTS).includes('Multi.epub')) fails.push(`files: ${fs.readdirSync(EXPORTS)}`)
    return { fails }
  })
}

// --------------------------------------------------------- the keyboard --

async function focusCases(mode) {
  page.setDefaultTimeout(6000)
  const inText = async () => (await state()).focused
  const chosen = () => page.evaluate(() => document.activeElement?.closest('[role^="menuitem"]')?.firstChild?.textContent ?? null)
  const items = (menu) => page.locator(`${menu} > [role="menuitem"]`)

  await runCase(mode, 'focus-after-a-dialog', async () => {
    const fails = []
    await openByTree('Target')
    await waitTitle('Target')
    await page.locator('.ProseMirror').click()
    for (const [name, key, dialog] of [['palette', 'Control+KeyP', '.palette'], ['shortcuts', 'Control+Slash', '[aria-modal="true"]']]) {
      const before = await state()
      await page.keyboard.press(key)
      await page.waitForSelector(dialog)
      await wait(150)
      if (await inText()) fails.push(`${name}: the focus stayed in the text`)
      await page.keyboard.press('Escape')
      await page.waitForSelector(dialog, { state: 'detached' })
      await wait(120)
      const after = await state()
      if (!after.focused) fails.push(`${name}: the cursor is not back in the text, but in ${await page.evaluate(() => document.activeElement.outerHTML.slice(0, 120))}`)
      if (after.anchor !== before.anchor) fails.push(`${name}: the cursor moved, ${before.anchor} to ${after.anchor}`)
    }
    return { fails }
  })

  await runCase(mode, 'menus-by-the-keyboard', async () => {
    const fails = []
    const eq = (got, want, what) => got === want || fails.push(`${what}: ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`)
    await page.locator('.toolbar__menu-btn').focus()
    await page.keyboard.press('Enter')
    await page.waitForSelector('.toolbar__menu')
    await wait(80)
    const names = (await items('.toolbar__menu').evaluateAll((all) => all.map((i) => i.firstChild.textContent)))
    eq(await chosen(), names[0], 'the first item')
    await page.keyboard.press('ArrowDown')
    eq(await chosen(), names[1], 'down')
    await page.keyboard.press('End')
    eq(await chosen(), names[names.length - 1], 'End')
    await page.keyboard.press('ArrowDown')
    eq(await chosen(), names[0], 'round to the first')
    await page.keyboard.press('Escape')
    await wait(120)
    eq(await page.locator('.toolbar__menu').count(), 0, 'Escape closes it')
    eq(await page.evaluate(() => document.activeElement?.className.includes('toolbar__menu-btn')), true, 'back to its button')

    // The menu of the chapter one is at, not of the empty place.
    await openByTree('Multi')
    await waitTitle('Multi')
    await page.keyboard.press('Shift+F10')
    await page.waitForSelector('.ctx')
    await wait(80)
    eq(await page.locator('.ctx__item', { hasText: 'Delete' }).count(), 1, 'the menu of a chapter')
    const rename = page.locator('.ctx__item', { hasText: 'Rename' })
    for (let i = 0; i < 12 && !(await rename.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await wait(120)
    eq(await page.locator('.tree input').first().inputValue(), 'Multi', 'Enter chooses')
    await page.keyboard.press('Escape')
    return { fails }
  })
}

// --------------------------------------------------------------- run all --
for (const mode of MODES) {
  await launch(mode)
  await dragCases(mode)
  await keyboardCases(mode)
  await returnCases(mode)
  await emptyChapterCases(mode)
  if (mode.name === 'plain') await typingCases(mode)
  if (mode.name === 'plain') await reviewCases(mode)
  if (mode.name === 'plain') await lookCases(mode)
  if (mode.name === 'plain') await dialogCases(mode)
  if (mode.name === 'plain') await focusCases(mode)
  if (mode.name === 'plain') await notesCases(mode)
  if (mode.name === 'plain') await findCases(mode)
  if (mode.name === 'plain') await chatActionCases(mode)
  if (mode.name === 'plain') await chatContextCases(mode)
  // Last: it leaves the panels rearranged.
  if (mode.name === 'plain') await dockCases(mode)
  await app.close()
}

const failed = results.filter((r) => r.fails.length)
fs.writeFileSync(path.join(WORK, 'results.json'), JSON.stringify(results, null, 1))
console.log(`\n${results.length - failed.length}/${results.length} passed. Details: ${path.join(WORK, 'results.json')}`)
process.exit(failed.length ? 1 : 0)
