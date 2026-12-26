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

const REPO = path.resolve(import.meta.dirname, '../..')
const require = createRequire(path.join(REPO, 'package.json'))
const ELECTRON = require('electron')
const ONLY = process.argv[2] ? new RegExp(process.argv[2]) : null
const WORK = path.join(os.tmpdir(), 'leditor-ui-behavior')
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
  const launcher = path.join(WORK, 'launcher.js')
  fs.writeFileSync(
    launcher,
    `const { app } = require('electron'); app.setPath('userData', ${JSON.stringify(path.join(WORK, `udata-${mode.name}`))}); require(${JSON.stringify(path.join(REPO, 'out/main/index.js'))});\n`
  )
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
            const scroll = document.querySelector('.editor__scroll')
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

// --------------------------------------------------------------- run all --
for (const mode of MODES) {
  await launch(mode)
  await dragCases(mode)
  await keyboardCases(mode)
  await returnCases(mode)
  await emptyChapterCases(mode)
  if (mode.name === 'plain') await dialogCases(mode)
  if (mode.name === 'plain') await notesCases(mode)
  if (mode.name === 'plain') await chatContextCases(mode)
  await app.close()
}

const failed = results.filter((r) => r.fails.length)
fs.writeFileSync(path.join(WORK, 'results.json'), JSON.stringify(results, null, 1))
console.log(`\n${results.length - failed.length}/${results.length} passed. Details: ${path.join(WORK, 'results.json')}`)
process.exit(failed.length ? 1 : 0)
