// Visual consistency audit for the Leditor UI — see README.md.
// Usage: node tests/ui-audit/audit.mjs [state-regex]
// Opens every dialog, popover and panel of the built app (out/) and checks the
// rendered geometry and styles for the kind of slips that are easy to miss by
// eye: buttons of one row in different sizes, overlapping elements, cut-off
// text, stray separator lines, radii off the scale. Screenshots of every state
// go to <tmp>/leditor-ui-audit/. Exit code 1 when anything is found.
import { _electron as electron } from 'playwright-core'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { createRequire } from 'node:module'
import { buildProject } from '../editor-e2e/fixture.mjs'
import { loadI18n, writeLauncher } from '../launch.mjs'

const REPO = path.resolve(import.meta.dirname, '../..')
const require = createRequire(path.join(REPO, 'package.json'))
const ELECTRON = require('electron')
const ONLY = process.argv[2] ? new RegExp(process.argv[2]) : null
const THEMES = (process.env.UI_THEMES ?? 'dark,light').split(',').filter(Boolean)

// Russian unless another language is asked for: every state in any of them.
const LANG = process.env.UI_LANG ?? 'ru'
const WORK = path.join(os.tmpdir(), `leditor-ui-audit${process.env.UI_THEMES === undefined ? '' : `-${process.env.UI_THEMES || 'narrow'}`}${LANG === 'ru' ? '' : `-${LANG}`}`)
const PROJECT = path.join(WORK, 'Audit.bookproj')
fs.rmSync(WORK, { recursive: true, force: true })
fs.mkdirSync(WORK, { recursive: true })
buildProject(PROJECT)
// Folders (one nested) after the first chapters: the tree, the statistics'
// chapter list and the palette's paths have folder levels to show.
{
  const file = path.join(PROJECT, 'project.json')
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
  const take = (...titles) => titles.map((t) => {
    const i = manifest.tree.findIndex((n) => n.title === t)
    return manifest.tree.splice(i, 1)[0]
  })
  const folder = (id, title, children) => ({ id, type: 'folder', title, children })
  const scenes = folder('f-scenes', 'Сцены', take('E4', 'E5'))
  const part = folder('f-part', 'Часть первая', [...take('Target', 'AiDoc', 'E1'), scenes])
  manifest.tree.splice(manifest.tree.findIndex((n) => n.title === 'FindDoc') + 1, 0, part)
  fs.writeFileSync(file, JSON.stringify(manifest))
}
// A canvas and story cards.
{
  const file = path.join(PROJECT, 'project.json')
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
  manifest.tree.push({ id: 'cnv', type: 'canvas', title: 'Герои и сюжет', children: [] })
  fs.writeFileSync(file, JSON.stringify(manifest))
  const doc = (text) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
  const look = { fontFamily: '', fontSize: 16, color: 'ink', align: 'left' }
  const items = [
    { id: 'f1', type: 'frame', x: -40, y: -60, w: 620, h: 420, title: 'Семья', color: 'blue' },
    { id: 'c1', type: 'card', cardId: 'k1', x: 0, y: 0, w: 240, h: 170 },
    { id: 'c2', type: 'card', cardId: 'k2', x: 320, y: 140, w: 240, h: 140 },
    { id: 'n1', type: 'note', ...look, fill: 'yellow', x: 660, y: 180, w: 200, h: 160, doc: doc('Почему она вернулась?') },
    { id: 's1', type: 'shape', shape: 'ellipse', ...look, stroke: 'purple', fill: 'purple', size: 2, dash: false, opacity: 1, x: 660, y: 0, w: 180, h: 110, doc: doc('Развязка') },
    { id: 'l1', type: 'link', x: 0, y: 0, w: 0, h: 0, from: { item: 'c1' }, to: { item: 'c2' }, label: 'сестра', color: 'gray', size: 2, dash: false, arrows: 'end', curve: 'curve' }
  ]
  fs.mkdirSync(path.join(PROJECT, 'canvases'), { recursive: true })
  fs.writeFileSync(path.join(PROJECT, 'canvases', 'cnv.json'), JSON.stringify({ version: 1, items }))
  const card = (id, kind, name, fields) => ({ id, kind, name, aliases: [], workId: null, image: null, fields, sources: [] })
  const cards = [
    card('k1', 'character', 'Анна Грей', { role: 'Хозяйка дома у моря', appearance: 'Зелёные глаза, рыжие волосы' }),
    // As long as a model writes them: a list must not grow with its text.
    card('k2', 'character', 'Борис', {
      role: 'Брат Анны, владелец и бессменный смотритель самого посещаемого маяка на всём северном берегу, единственный источник новостей о том, что происходит за проливом.'
    }),
    card('k3', 'place', 'Дом у моря', { description: 'Старый, скрипит при ветре' })
  ]
  cards[0].sources = [{ field: 'role', docId: 'cnv', quote: 'Дом у моря достался ей от бабки.' }]
  fs.writeFileSync(path.join(PROJECT, 'cards.json'), JSON.stringify({ version: 1, cards }))
}
// A writing history (deterministic): the year map, week and month cards and
// the "Today" / "Edited" columns of the chapter list have something to show.
{
  const manifest = JSON.parse(fs.readFileSync(path.join(PROJECT, 'project.json'), 'utf8'))
  const ids = {}
  const walk = (nodes) => nodes.forEach((n) => ((ids[n.title] = n.id), walk(n.children ?? [])))
  walk(manifest.tree)
  const key = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const ago = (n) => {
    const d = new Date()
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - n)
  }
  const days = {}
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  for (let i = 0; i < 300; i++) {
    if (rnd() < 0.45) continue
    const added = Math.round(150 + rnd() * 1800)
    days[key(ago(i))] = { added, removed: Math.round(added * 0.1), minutes: Math.round(added / 25) }
  }
  days[key(ago(0))] = { added: 640, removed: 35, minutes: 42 }
  const minutesAgo = (m) => new Date(Math.floor(Date.now() / 60_000 - m) * 60_000).toISOString()
  const docs = {
    [ids.Multi]: { last: minutesAgo(3), days: { [key(ago(0))]: { added: 520, removed: 20 } } },
    [ids.AiDoc]: { last: minutesAgo(95), days: { [key(ago(0))]: { added: 120, removed: 15 } } },
    [ids.Rich]: { last: minutesAgo(60 * 26), days: { [key(ago(1))]: { added: 900, removed: 40 } } },
    [ids.Target]: { last: minutesAgo(60 * 24 * 9), days: {} }
  }
  fs.writeFileSync(path.join(PROJECT, 'stats.json'), JSON.stringify({ version: 1, days, docs }))
}
writeLauncher(path.join(WORK, 'launcher.js'), path.join(WORK, 'udata'))

const i18n = await loadI18n()
const t = i18n.makeTranslator(LANG)
const WORDS = Object.keys(i18n.en).map((key) => t(key))
const LABELS = {
  settings: t('cmd.settings'),
  shortcuts: t('cmd.shortcuts'),
  export: t('cmd.export'),
  import: t('cmd.import'),
  backups: t('cmd.backups'),
  versions: t('versions.title'),
  recover: t('recover.title'),
  stats: t('cmd.stats'),
  board: t('cmd.board'),
  combined: t('cmd.combined'),
  kinds: t('cmd.cardKinds'),
  collect: t('cmd.collectCards')
}

/**
 * Known, intentional exceptions: [check, selector the element matches].
 * Keep this short — every entry is a place the checks do not look at.
 */
const ALLOW = [
  // The editor's own text (user content, not UI).
  ['*', '.ProseMirror *'],
  ['*', '.combined__page *'],
  ['*', '.canvas__stage *'],
  // The font of a text on the canvas: cut with an ellipsis in a small window.
  ['select-cut', '.cv-select--font'],
  ['*', '.chat__bubble *'],
  // The send button is a filled accent circle with its own glyph, not one of
  // the row's plain icon buttons.
  ['row-icons', '.chat__field-row svg'],
  // The marker and the small arrow to its colors are one split button.
  ['row-icons', '.fmt__marker svg'],
  // The options of the search sit inside its field.
  ['row-heights', '.find__input'],
  // Effort levels: a name with a one-line explanation under it, by design.
  // Each line is still checked for clipping.
  ['wrapped', '.chat__model-item--rich'],
  // A card in the list: its name, and who it is under it.
  ['wrapped', '.cast__row'],
  // An earlier version: its time, and what it is under it.
  ['wrapped', '.versions__item'],
  // The start screen: two lines and a date in a row, the cross in the date's
  // place while the row is pointed at, a quiet button beside the main ones.
  ['wrapped', '.start__open'],
  ['overlap', '.start__item, .start__item *'],
  ['row-outlines', '.start__actions > .btn, .start__recover']
]

// ------------------------------------------------------------------ checks --
// Runs in the page. `rootSel` limits the audit to the open dialog/popover.
async function runChecks({ rootSel, allow, words }) {
  const root = (rootSel && document.querySelector(rootSel)) || document.body
  const issues = []
  const allowed = (check, el) =>
    allow.some(([c, sel]) => (c === '*' || c === check) && el.matches(sel))
  const report = (check, el, detail, level = 'error') => {
    if (allowed(check, el)) return
    issues.push({ check, at: describe(el), detail, level })
  }

  function describe(el) {
    const parts = []
    for (let n = el; n && n !== document.body && parts.length < 4; n = n.parentElement) {
      const cls = [...n.classList].filter((c) => !c.startsWith('is-')).slice(0, 2)
      parts.unshift(n.tagName.toLowerCase() + (cls.length ? '.' + cls.join('.') : ''))
    }
    const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 30)
    return parts.join(' > ') + (text ? ` "${text}"` : '')
  }

  /** The part of the element not clipped away by scrolling/overflow ancestors. */
  function visibleRect(el) {
    let r = el.getBoundingClientRect()
    let box = { l: r.left, t: r.top, r: r.right, b: r.bottom }
    for (let p = el.parentElement; p; p = p.parentElement) {
      const cs = getComputedStyle(p)
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
        const pr = p.getBoundingClientRect()
        box = {
          l: Math.max(box.l, pr.left),
          t: Math.max(box.t, pr.top),
          r: Math.min(box.r, pr.right),
          b: Math.min(box.b, pr.bottom)
        }
      }
    }
    return box.r - box.l >= 1 && box.b - box.t >= 1 ? box : null
  }

  function shown(el) {
    const cs = getComputedStyle(el)
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false
    return visibleRect(el) !== null
  }

  const els = [...root.querySelectorAll('*')].filter(shown)
  const px = (v) => parseFloat(v) || 0
  const transparent = (c) => c === 'transparent' || /rgba\(.*,\s*0\)$/.test(c)
  const isRow = (el) => {
    const cs = el && getComputedStyle(el)
    return !!cs && cs.display.includes('flex') && !cs.flexDirection.startsWith('column')
  }
  const textButton = (el) =>
    el.tagName === 'BUTTON' && (el.textContent ?? '').trim() !== '' && el.children.length < 3
  const isControl = (el) =>
    textButton(el) ||
    el.tagName === 'SELECT' ||
    (el.tagName === 'INPUT' && /^(text|search|number|)$/.test(el.type) && !el.closest('.numfield')) ||
    el.classList.contains('numfield')

  // 1. Controls side by side in one row: same height and text size.
  const rows = new Map()
  for (const el of els) {
    if (!isControl(el) || !isRow(el.parentElement)) continue
    if (!rows.has(el.parentElement)) rows.set(el.parentElement, [])
    rows.get(el.parentElement).push(el)
  }
  for (const [, list] of rows) {
    if (list.length < 2) continue
    const hs = list.map((e) => Math.round(e.getBoundingClientRect().height))
    const fs = list.filter(textButton).map((e) => getComputedStyle(e).fontSize)
    if (Math.max(...hs) - Math.min(...hs) > 1) {
      report('row-heights', list[0], list.map((e, i) => `${describe(e)}: ${hs[i]}px`).join(' | '))
    }
    if (new Set(fs).size > 1) report('row-font-sizes', list[0], [...new Set(fs)].join(' vs '))
    // Text buttons side by side: one outline (shadow/border), so their edges
    // read the same whatever their colors.
    const outline = (e) => {
      const c = getComputedStyle(e)
      const shadow = c.boxShadow === 'none' ? 'none' : c.boxShadow.replace(/rgba?\([^)]*\)/g, 'C')
      return `${shadow} / ${c.borderTopWidth} ${c.borderRadius}`
    }
    // (Segments and toggles differ by state on purpose.)
    const buttons = list.filter(
      (e) => textButton(e) && !e.matches('[role="radio"], [role="tab"], [aria-pressed], .is-active')
    )
    const outlines = new Set(buttons.map(outline))
    if (buttons.length > 1 && outlines.size > 1) {
      report('row-outlines', buttons[0], [...outlines].join(' vs '))
    }
  }

  // 2. A neutral top/bottom line on an item of a horizontal row: a list's row
  //    separator leaking onto the parts of a single row.
  const borderColors = new Set(
    ['--border', '--border-strong'].map((v) => {
      const probe = document.createElement('div')
      probe.style.color = `var(${v})`
      document.body.append(probe)
      const c = getComputedStyle(probe).color
      probe.remove()
      return c
    })
  )
  for (const el of els) {
    if (!isRow(el.parentElement) || el.parentElement.children.length < 2) continue
    const cs = getComputedStyle(el)
    const sides = ['Top', 'Right', 'Bottom', 'Left'].filter(
      (s) => px(cs[`border${s}Width`]) > 0 && cs[`border${s}Style`] !== 'none'
    )
    if (
      sides.length === 1 &&
      (sides[0] === 'Top' || sides[0] === 'Bottom') &&
      borderColors.has(cs[`border${sides[0]}Color`])
    ) {
      report('stray-separator', el, `border-${sides[0].toLowerCase()} inside a row`)
    }
  }

  // 3. Overlapping boxes: text, controls and icons that run into each other.
  const leaves = els.filter((el) => {
    if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') return false
    if (/^(BUTTON|INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || el.tagName.toLowerCase() === 'svg')
      return true
    if ([...el.children].some(shown)) return false
    return [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim())
  })
  const rects = leaves.map(visibleRect)
  // A menu or popover floats over the content on purpose: only boxes on the
  // same layer may not overlap.
  const layerOf = (el) => {
    for (let n = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n)
      if ((cs.position === 'absolute' || cs.position === 'fixed') && cs.zIndex !== 'auto') return n
    }
    return null
  }
  const layers = leaves.map(layerOf)
  for (let i = 0; i < leaves.length; i++) {
    const a = rects[i]
    if (!a) continue
    for (let j = i + 1; j < leaves.length; j++) {
      const b = rects[j]
      if (!b || layers[i] !== layers[j]) continue
      if (leaves[i].contains(leaves[j]) || leaves[j].contains(leaves[i])) continue
      const w = Math.min(a.r, b.r) - Math.max(a.l, b.l)
      const h = Math.min(a.b, b.b) - Math.max(a.t, b.t)
      if (w > 2 && h > 2) {
        report('overlap', leaves[i], `${describe(leaves[j])} (${Math.round(w)}x${Math.round(h)}px)`)
      }
    }
  }

  // 4. Text cut off without an ellipsis, and selects too narrow for their value.
  const canvas = document.createElement('canvas').getContext('2d')
  for (const el of els) {
    const cs = getComputedStyle(el)
    if (el.tagName === 'SELECT') {
      if (cs.appearance !== 'base-select') report('native-select', el, 'its list is drawn by the system, not by the app')
      const text = el.selectedOptions[0]?.textContent ?? ''
      canvas.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
      const need = canvas.measureText(text).width + px(cs.paddingLeft) + px(cs.paddingRight)
      if (need > el.clientWidth + 1) {
        report('select-cut', el, `"${text}" needs ${Math.round(need)}px, has ${el.clientWidth}px`)
      }
      continue
    }
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim())
    if (!hasText || /^(INPUT|TEXTAREA)$/.test(el.tagName)) continue
    if (
      cs.overflowX !== 'visible' &&
      cs.textOverflow !== 'ellipsis' &&
      el.scrollWidth > el.clientWidth + 1
    ) {
      report('text-cut', el, `${el.scrollWidth}px of text in ${el.clientWidth}px`)
    }
    // Names given by the writer may end in an ellipsis; the app's own words may not.
    if (cs.overflowX !== 'visible' && el.scrollWidth > el.clientWidth && words.includes(el.textContent.trim())) {
      report('word-cut', el, `${el.scrollWidth}px of text in ${el.clientWidth}px`)
    }
  }

  // 4b. Text cut by an ancestor that hides its overflow (not a scrolling
  //     area — what scrolls can be scrolled to): the end of a status line
  //     sliced off by the column's edge.
  for (const el of els) {
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim())
    if (!hasText) continue
    const r = el.getBoundingClientRect()
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      // Chapters with no room side by side scroll sideways.
      if (p.matches('.editor__panes') && p.scrollWidth > p.clientWidth) break
      const pcs = getComputedStyle(p)
      if (!/hidden|clip/.test(pcs.overflowX)) continue
      if (pcs.textOverflow === 'ellipsis') break
      const pr = p.getBoundingClientRect()
      const cut = Math.max(0, r.right - pr.right) + Math.max(0, pr.left - r.left)
      if (cut > 1 && r.left < pr.right && r.right > pr.left) {
        report('clipped', el, `${Math.round(cut)}px cut off by ${p.className || p.tagName.toLowerCase()}`)
      }
      break
    }
  }

  // 5. Buttons and tabs wrapping onto a second line.
  for (const el of els) {
    if (!(textButton(el) || el.getAttribute('role') === 'tab')) continue
    const cs = getComputedStyle(el)
    const line = px(cs.lineHeight) || px(cs.fontSize) * 1.3
    // Lines of the text itself (an icon beside it is not a line).
    const tops = new Set()
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.data.trim()) continue
      const range = document.createRange()
      range.selectNodeContents(n)
      for (const rect of range.getClientRects()) if (rect.width > 1) tops.add(Math.round(rect.top))
    }
    const lines = tops.size
    if (lines > 1 && el.getBoundingClientRect().height > line * 1.6) {
      report('wrapped', el, `${lines} lines`)
    }
  }

  // 6. A one-sided inset bar (box-shadow) on a rounded box bends with the
  //    corners into a "(" shape.
  for (const el of els) {
    const cs = getComputedStyle(el)
    if (!cs.boxShadow.includes('inset') || px(cs.borderTopLeftRadius) + px(cs.borderBottomLeftRadius) === 0)
      continue
    const side = /inset\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+0px\s+0px|(-?[\d.]+)px\s+(-?[\d.]+)px\s+0px\s+0px\s+inset/.exec(
      cs.boxShadow
    )
    if (side && side.slice(1).some((v) => v && Number(v) !== 0)) {
      report('curved-bar', el, `inset side bar on a ${cs.borderTopLeftRadius} rounded box`)
    }
  }

  // 7. Corner radii on the scale (4/6/8/12), or fully round.
  const SCALE = [0, 2, 4, 6, 8, 12]
  for (const el of els) {
    const cs = getComputedStyle(el)
    const painted =
      !transparent(cs.backgroundColor) ||
      (px(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none') ||
      cs.boxShadow !== 'none'
    if (!painted) continue
    const r = el.getBoundingClientRect()
    const half = Math.min(r.width, r.height) / 2
    for (const corner of ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft']) {
      const v = px(cs[`border${corner}Radius`])
      // v + 1: the inner radius of a child flush inside a 1px border.
      if (SCALE.includes(v) || SCALE.includes(v + 1) || v >= half - 1) continue
      report('radius', el, `${v}px`)
      break
    }
  }

  // 8. Background images that do not load (e.g. a data: URI the CSP blocks:
  //    fine in dev, which runs without the CSP, gone in the built app).
  const urls = new Map()
  for (const el of els) {
    for (const m of getComputedStyle(el).backgroundImage.matchAll(/url\("([^"]+)"\)/g)) {
      if (!urls.has(m[1])) urls.set(m[1], el)
    }
  }
  for (const [url, el] of urls) {
    const img = new Image()
    img.src = url
    const ok = await new Promise((resolve) => {
      img.onload = () => resolve(img.naturalWidth > 0)
      img.onerror = () => resolve(false)
    })
    if (!ok) report('broken-image', el, url.slice(0, 80))
  }

  // 9. Text contrast (WCAG AA): 4.5:1, or 3:1 for large text (24px, or
  //    18.66px bold). Colors are read through a canvas, so color-mix() and
  //    alpha are resolved the way they are painted.
  const ctx = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })
  const rgba = (css) => {
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = '#000'
    ctx.fillStyle = css
    ctx.fillRect(0, 0, 1, 1)
    const d = ctx.getImageData(0, 0, 1, 1).data
    return [d[0], d[1], d[2], d[3] / 255]
  }
  const over = (top, under) => {
    const a = top[3]
    return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1)
  }
  /** The color behind an element: its own and its ancestors' backgrounds. */
  const backdrop = (el) => {
    const layers = []
    for (let n = el; n; n = n.parentElement) {
      const c = rgba(getComputedStyle(n).backgroundColor)
      if (c[3] > 0) layers.push(c)
      if (c[3] >= 1) break
    }
    let color = [255, 255, 255, 1]
    for (let i = layers.length - 1; i >= 0; i--) color = over(layers[i], color)
    return color
  }
  const lum = ([r, g, b]) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  }
  for (const el of els) {
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim())
    if (!hasText || el.closest(':disabled, [aria-disabled="true"], .is-disabled, [hidden]')) continue
    const cs = getComputedStyle(el)
    // Elements whose background is an image or gradient: not measurable here.
    if (cs.backgroundImage !== 'none') continue
    let opacity = 1
    for (let n = el; n; n = n.parentElement) opacity *= Number(getComputedStyle(n).opacity)
    const bg = backdrop(el)
    const fg0 = rgba(cs.color)
    if (fg0[3] === 0) continue // transparent text: drawn by something else
    const fg = over([fg0[0], fg0[1], fg0[2], fg0[3] * opacity], bg)
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x)
    const ratio = (a + 0.05) / (b + 0.05)
    const size = px(cs.fontSize)
    const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700)
    // Below 3:1 text is hard to read for anyone: an error. Between 3:1 and
    // the AA level: a warning (secondary text such as hints and units).
    const need = large ? 3 : 4.5
    const what = `${ratio.toFixed(2)}:1 (${cs.color} on rgb(${bg.slice(0, 3).map(Math.round).join(', ')}))`
    if (ratio < 3) report('contrast', el, `${what}, under 3:1`)
    else if (ratio < need) report('contrast-aa', el, `${what}, AA needs ${need}:1`, 'warn')
  }

  // 10. Icons on the size scale.
  //     Off the scale: a warning. Icon buttons side by side in one row
  //     with icons of different sizes: an error.
  const ICONS = [10, 12, 14, 16, 18, 20, 24, 32]
  const iconRows = new Map()
  for (const el of els) {
    if (el.tagName.toLowerCase() !== 'svg' || el.parentElement?.closest('svg')) continue
    const r = el.getBoundingClientRect()
    const w = Math.round(r.width)
    const h = Math.round(r.height)
    if (w !== h || !ICONS.includes(w)) report('icon-size', el, `${w}x${h}px`, 'warn')
    const btn = el.parentElement
    if (btn?.tagName === 'BUTTON' && !(btn.textContent ?? '').trim() && isRow(btn.parentElement)) {
      if (!iconRows.has(btn.parentElement)) iconRows.set(btn.parentElement, [])
      iconRows.get(btn.parentElement).push([el, `${w}x${h}`])
    }
  }
  for (const [, list] of iconRows) {
    const sizes = new Set(list.map(([, s]) => s))
    if (sizes.size > 1) report('row-icons', list[0][0], [...sizes].join(' vs '))
  }

  // 11. Parts of the UI cut off by the window's edge.
  for (const el of els) {
    if (!(isControl(el) || el.tagName.toLowerCase() === 'svg' || el.getAttribute('role') === 'tab')) continue
    const r = el.getBoundingClientRect()
    const box = visibleRect(el)
    if (!box) continue
    // What scrolling containers clip is fine; what the window's edge cuts is not.
    if (box.r > innerWidth + 1 || box.b > innerHeight + 1 || box.l < -1) {
      report('offscreen', el, `${Math.round(r.left)},${Math.round(r.top)}–${Math.round(r.right)},${Math.round(r.bottom)} in ${innerWidth}x${innerHeight}`)
    }
  }

  // Look of every button, for the cross-state comparison (variant-drift).
  const looks = []
  for (const el of els) {
    if (!el.classList.contains('btn')) continue
    const cs = getComputedStyle(el)
    looks.push({
      kind: [...el.classList].filter((c) => !c.startsWith('is-')).sort().join('.'),
      look: `h ${Math.round(el.getBoundingClientRect().height)} / ${cs.fontSize} ${cs.fontWeight} / r ${cs.borderTopLeftRadius} / pad ${cs.paddingLeft}`,
      at: describe(el)
    })
  }

  return { issues, looks }
}

/**
 * Keyboard focus inside a dialog: every stop shows a visible focus mark, and
 * Tab stays inside the dialog.
 */
async function focusChecks(rootSel) {
  const issues = []
  if (!rootSel) return issues
  const start = await page.evaluate((sel) => {
    const root = document.querySelector(sel)
    return !!root && root.contains(document.activeElement)
  }, rootSel)
  if (!start) return issues
  const seen = new Set()
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab')
    const r = await page.evaluate(async (sel) => {
      // State-driven marks (a React class set on focus) land a frame later.
      const frame = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)))
      const root = document.querySelector(sel)
      const el = document.activeElement
      const describe = (el) => {
        const cls = [...el.classList].filter((c) => !c.startsWith('is-')).slice(0, 2)
        const text = (el.textContent || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').trim().slice(0, 30)
        return `${el.tagName.toLowerCase()}${cls.length ? '.' + cls.join('.') : ''}${text ? ` "${text}"` : ''}`
      }
      if (!el || el === document.body) return { escaped: 'body' }
      if (!root?.contains(el)) return { escaped: describe(el) }
      // A field whose dropdown is open already shows the focus ring.
      if (el.closest('.numfield.is-open')) return { at: describe(el), ring: true, native: false }
      // The mark may be drawn by a wrapper (:focus-within), e.g. a number field.
      const look = () =>
        [el, el.parentElement, el.parentElement?.parentElement, el.parentElement?.parentElement?.parentElement]
          .filter(Boolean)
          .map((n) => {
            const c = getComputedStyle(n)
            return [c.outlineStyle !== 'none' ? `${c.outlineWidth} ${c.outlineColor}` : '', c.boxShadow, c.borderColor, c.backgroundColor].join('|')
          })
          .join('||')
      const focused = look()
      // The browser's own focus outline (outline-style: auto) instead of the app's ring.
      const native = getComputedStyle(el).outlineStyle === 'auto'
      el.blur()
      await frame()
      const blurred = look()
      el.focus()
      await frame()
      return { at: describe(el), ring: focused !== blurred, native }
    }, rootSel)
    if (r.escaped) {
      issues.push({ check: 'focus-escape', at: r.escaped, detail: 'Tab moved the focus out of the dialog', level: 'error' })
      break
    }
    if (seen.has(r.at)) break
    seen.add(r.at)
    if (!r.ring) issues.push({ check: 'focus-ring', at: r.at, detail: 'no visible change when focused with Tab', level: 'error' })
    else if (r.native) issues.push({ check: 'focus-ring', at: r.at, detail: "the browser's own focus outline, not the app's ring", level: 'error' })
  }
  return issues
}

// ------------------------------------------------------------------ states --
const app = await electron.launch({
  executablePath: ELECTRON,
  args: [path.join(WORK, 'launcher.js'), PROJECT],
  timeout: 60_000
})
const page = await app.firstWindow()
await page.waitForSelector('.tree__label', { timeout: 30_000 })
// Console errors (failed loads, CSP blocks, exceptions) while a state is open.
let consoleErrors = []
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200))
})
page.on('pageerror', (e) => consoleErrors.push(String(e).slice(0, 200)))
async function setWindowSize(w, h) {
  // The app maximizes its window once it is shown (asynchronously, after the
  // page has loaded), and a maximized window ignores a new size: wait for
  // that, then restore it.
  const maximized = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized())
  for (let i = 0; i < 30 && !(await maximized()); i++) await wait(100)
  let got
  // On a busy machine it may still come after the wait: then once more.
  for (let attempt = 0; attempt < 5; attempt++) {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize())
    for (let i = 0; i < 30 && (await maximized()); i++) await wait(100)
    await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h])
    await wait(300)
    got = await page.evaluate(() => [innerWidth, innerHeight])
    if (Math.abs(got[0] - w) <= 2 && Math.abs(got[1] - h) <= 2) return
  }
  throw new Error(`window is ${got}, wanted ${w}x${h}`)
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

async function topModal() {
  return page.evaluate(() => {
    const list = [...document.querySelectorAll('[class*="__backdrop"]')].filter(
      (el) => el.getBoundingClientRect().width > 0
    )
    const top = list[list.length - 1]
    if (!top) return null
    top.setAttribute('data-audit-root', '')
    return '[data-audit-root]'
  })
}

async function command(label) {
  await page.keyboard.press('Control+KeyP')
  await page.waitForSelector('.palette__input')
  await page.fill('.palette__input', label)
  await wait(150)
  await page.keyboard.press('Enter')
  await wait(400)
}

/** Forget the chosen order of the statistics' chapter list (a state may change it). */
async function resetStatsSort() {
  await page.evaluate(() => localStorage.removeItem('leditor:stats-sort'))
}

/** Fake (or stop faking) a signed-in ChatGPT account in the main process. */
async function fakeChatgptStatus(on) {
  await app.evaluate(({ ipcMain }, on) => {
    const channel = 'ai:chatgptStatus'
    const handlers = ipcMain._invokeHandlers
    if (!handlers) throw new Error('ipcMain._invokeHandlers is not available')
    if (on) {
      globalThis.__auditStatus ??= handlers.get(channel)
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, () => ({
        storageAvailable: true,
        signedIn: true,
        email: 'writer@example.com',
        planEnabled: true,
        needsSignIn: false,
        registered: true
      }))
    } else if (globalThis.__auditStatus) {
      ipcMain.removeHandler(channel)
      handlers.set(channel, globalThis.__auditStatus)
    }
  }, on)
}

async function closeAll() {
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Escape')
    await wait(120)
  }
  await page.evaluate(() =>
    document.querySelectorAll('[data-audit-root]').forEach((e) => e.removeAttribute('data-audit-root'))
  )
}

async function openChapterPicker() {
  await page.locator('.panel--right .dock__tab').first().click()
  await page.locator('button.chat__chip').last().click()
  await page.waitForSelector('.assist__tree')
  await wait(200)
}

async function openCanvas() {
  await page.locator('.center-tabs__tab').last().click()
  await page.waitForSelector('.canvas__stage')
  await wait(300)
  await page.locator('.canvas__fit').click()
  await page.waitForSelector('[data-item=s1]')
  await wait(200)
}

async function openChapter() {
  await page.locator('.tree__label').nth(1).click()
  await wait(400)
}

/** name → how to get there; returns the root selector to audit (null = whole window). */
const STATES = [
  ['main', async () => null],
  [
    'chapters-side-by-side',
    async () => null,
    async (audit) => {
      for (const n of [2, 3]) {
        await page.locator('.tree__row--document').nth(n + 1).click({ button: 'right' })
        await page.locator('.ctx__item', { hasText: t('tree.openBeside') }).click()
        await wait(300)
        await audit(`chapters-side-by-side-${n}`, null)
      }
      // The search in a pane this narrow.
      await page.keyboard.press('Control+KeyH')
      await page.locator('.find__input').first().fill('а')
      await wait(400)
      await audit('find-narrow', null)
      await page.keyboard.press('Escape')
      await page.keyboard.press('Control+KeyW')
      await page.keyboard.press('Control+KeyW')
    }
  ],
  [
    'appearance-popover',
    async () => {
      await page.locator('.fmt__btn--wide').last().click()
      await wait(200)
      return '.appearance'
    }
  ],
  [
    'marker-colors',
    async () => {
      // In a narrow window the marker is in the "⋯" menu.
      if (!(await page.locator('.fmt__marker-more').count())) await page.locator('.fmt > .fmt__dropdown > .fmt__btn').last().click()
      await page.locator('.fmt__marker-more').click()
      await wait(200)
      return '.fmt__marker-menu'
    }
  ],
  [
    'palette-commands',
    async () => {
      await page.keyboard.press('Control+KeyP')
      await wait(250)
      return '.palette'
    }
  ],
  [
    'palette-chapters',
    async () => {
      await page.keyboard.press('Control+KeyO')
      await wait(250)
      return '.palette'
    }
  ],
  ['shortcuts', async () => (await command(LABELS.shortcuts), topModal())],
  ['stats', async () => (await resetStatsSort(), await command(LABELS.stats), topModal())],
  [
    'stats-chapters',
    // The default order: recently written chapters first.
    async () => {
      await resetStatsSort()
      await command(LABELS.stats)
      await page.evaluate(() => document.querySelector('.stats__table--docs')?.scrollIntoView({ block: 'start' }))
      await wait(150)
      return topModal()
    }
  ],
  [
    'stats-chars',
    // In characters, with the longest texts: the average, the note on the estimate.
    async () => {
      await command(LABELS.stats)
      await page.locator('.stats__unit button').nth(1).click()
      await wait(150)
      return topModal()
    }
  ],
  [
    'stats-chars-year',
    async () => {
      await command(LABELS.stats)
      await page.locator('.stats__section .stats__segmented button').nth(1).click()
      await page.evaluate(() => document.querySelector('.stats__year')?.scrollIntoView({ block: 'center' }))
      await wait(150)
      return topModal()
    }
  ],
  [
    'stats-year',
    async () => {
      await page.evaluate(() => localStorage.removeItem('leditor:stats-unit'))
      await command(LABELS.stats)
      await page.locator('.stats__section .stats__segmented button').nth(1).click()
      await page.evaluate(() => document.querySelector('.stats__year')?.scrollIntoView({ block: 'center' }))
      await wait(150)
      return topModal()
    }
  ],
  [
    'stats-empty-shown',
    // The tree order, with folders and the empty chapters shown.
    async () => {
      await command(LABELS.stats)
      await page.locator('.stats__select').selectOption('tree')
      await page.locator('.stats__empty-toggle').click()
      await page.evaluate(() => document.querySelector('.stats__folder-row')?.scrollIntoView({ block: 'center' }))
      await wait(150)
      return topModal()
    }
  ],
  [
    'stats-picked',
    // Statistics of the chapters picked in the tree.
    async () => {
      await page.locator('.tree__row--document').nth(3).click({ modifiers: ['Control'] })
      await page.locator('.tree__row--document').nth(3).click({ button: 'right' })
      await page.locator('.ctx__item', { hasText: `${t('stats.title')} (2)` }).click()
      await wait(250)
      return topModal()
    }
  ],
  [
    'tree-move',
    // The folders the chapters picked in the tree can be moved to.
    async () => {
      await page.locator('.tree__row--document').nth(3).click({ modifiers: ['Control'] })
      await page.locator('.tree__row--document').nth(3).click({ button: 'right' })
      await page.locator('.ctx__item', { hasText: t('tree.moveToN').replace('{n}', '2') }).click()
      await wait(250)
      return topModal()
    }
  ],
  ['backups', async () => (await command(LABELS.backups), topModal())],
  [
    'backups-versions',
    async () => {
      // A version other than the present text: one paragraph shorter.
      const folder = path.join(PROJECT, 'backups')
      const copy = path.join(folder, fs.readdirSync(folder).sort()[0])
      const file = path.join(copy, 'content', 't-multi.json')
      const doc = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (doc.content.length > 2) {
        doc.content.pop()
        fs.writeFileSync(file, JSON.stringify(doc))
        const meta = path.join(copy, 'meta.json')
        fs.writeFileSync(meta, JSON.stringify({ ...JSON.parse(fs.readFileSync(meta, 'utf8')), files: undefined }))
      }
      await page.locator('.tree__label', { hasText: /^Multi$/ }).click()
      await wait(300)
      await command(LABELS.versions)
      await page.waitForSelector('.versions__text p')
      return topModal()
    }
  ],
  [
    'recover',
    async () => {
      await command(LABELS.recover)
      await page.waitForSelector('.recover__item')
      return topModal()
    }
  ],
  ...['Word', 'EPUB', 'FB2'].map((format) => [
    `export-${format.toLowerCase()}`,
    async () => {
      await command(LABELS.export)
      await page.locator('.export__format', { hasText: format }).click()
      await wait(150)
      return topModal()
    }
  ]),
  ['import-start', async () => (await command(LABELS.import), topModal())],
  [
    'import-files',
    async () => {
      await command(LABELS.import)
      const at = (name) => path.join(REPO, 'tests/import-fixtures', name)
      const bad = path.join(WORK, 'Глава с очень длинным названием файла, которое никуда не помещается.docx')
      fs.writeFileSync(bad, 'x')
      await page.locator('.import input[type=file]').setInputFiles([at('word.docx'), at('calibre.epub'), bad])
      await page.waitForFunction(() => document.querySelectorAll('.import__file').length === 3)
      await page.locator('.import__row input').nth(2).click()
      await wait(150)
      return topModal()
    }
  ],
  [
    'export-size-dropdown',
    async () => {
      await command(LABELS.export)
      await page.locator('.export .numfield__drop').first().click()
      await wait(150)
      return topModal()
    }
  ],
  [
    'tree-open-and-selected',
    async () => {
      // The open chapter stays marked while another row is selected.
      await page.locator('.tree__label').nth(1).click()
      await page.locator('.tree__label').nth(3).click({ modifiers: ['Control'] })
      await page.locator('.tree__label').nth(1).click({ modifiers: ['Control'] })
      await wait(150)
      const marked = await page.locator('.tree__row.is-open:not(.is-selected)').count()
      if (!marked) throw new Error('tree-open-and-selected: no open-but-unselected row')
      return '.tree'
    }
  ],
  [
    'settings',
    async () => {
      await command(LABELS.settings)
      return topModal()
    },
    // Every tab of the dialog is a sub-state.
    async (audit) => {
      const tabs = await page.locator('.settings__nav-item').count()
      for (let i = 0; i < tabs; i++) {
        await page.locator('.settings__nav-item').nth(i).click()
        await wait(200)
        const name = (await page.locator('.settings__nav-item').nth(i).textContent()).trim()
        await audit(`settings/${name}`, '[data-audit-root]')
        if (name !== t('settings.tabUpdate')) continue
        await page.locator('.settings__minor-btn', { hasText: t('update.whatsNew') }).click()
        await audit('whats-new', '.whats-new')
        await page.keyboard.press('Escape')
        // What a check has led to, under its button.
        for (const status of [
          { state: 'available', version: '9.9.9' },
          { state: 'downloaded', version: '9.9.9', notes: [] },
          { state: 'error', message: 'net::ERR_CONNECTION_TIMED_OUT https://example.com/releases/latest.yml' },
          // macOS: found, downloaded on request, put in place by hand.
          { state: 'found', version: '9.9.9', notes: [] },
          { state: 'downloading', percent: 42 },
          { state: 'error', message: 'HTTP 404', page: 'https://example.com/' },
          { state: 'downloaded', version: '9.9.9', notes: [], byHand: true }
        ]) {
          const name2 = status.byHand ? 'by-hand' : status.page ? 'failed' : status.state
          await app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].webContents.send('update:status', s), status)
          await wait(100)
          // Shown over the settings: the offer to restart, or to download.
          if (await page.locator('.whats-new').count()) {
            await audit(status.state === 'downloaded' && !status.byHand ? 'update-ready' : `update-${name2}`, '.whats-new')
            // An offer stays open while its download goes on.
            if (['found', 'downloading'].includes(name2)) continue
            await page.locator('.whats-new .modal__btn').first().click()
          }
          await audit(`settings/${name}-${name2}`, '[data-audit-root]')
        }
      }
    }
  ],
  ['chat-chapters-none', async () => (await openChapterPicker(), topModal())],
  [
    'chat-chapters-picked',
    // A folder with one chapter left out (a partial checkbox): sent whole, then
    // as retellings.
    async () => {
      await openChapterPicker()
      const row = (title) => page.locator('.assist__row', { has: page.getByText(title, { exact: true }) })
      await row('Часть первая').locator('input').check()
      await row('Часть первая').locator('.assist__toggle').click()
      await row('AiDoc').locator('input').uncheck()
      await wait(200)
      return topModal()
    },
    async (audit) => {
      await audit('chat-chapters-picked', '[data-audit-root]')
      await page.locator('.assist__mode').nth(1).click()
      await wait(200)
      await audit('chat-chapters-retellings', '[data-audit-root]')
      await page.locator('.assist__mode').first().click()
      const text = page.locator('.assist__text').first()
      const before = (await text.boundingBox()).height
      await text.fill(Array.from({ length: 6 }, (_, i) => `Указание ${i + 1}.`).join('\n'))
      const after = (await text.boundingBox()).height
      if (after <= before) throw new Error(`the instructions field did not grow: ${before} → ${after}`)
      await audit('chat-instructions-long', '[data-audit-root]')
      await text.fill('')
      await page.keyboard.press('Escape')
      await wait(200)
      // The strip above the chat with chapters attached.
      await audit('chat-chapters-attached', '.panel--right')
      await openChapterPicker()
      await page.locator('.assist__side .settings__minor-btn').click()
    }
  ],
  [
    'chat-actions',
    // What the assistant offers under its reply, before and after the click.
    // The conversation is written to disk as it would have been kept.
    async () => {
      const block = (action) => '```leditor\n' + JSON.stringify(action) + '\n```'
      const says = (text, action, more) => [
        { role: 'user', content: 'Сделай, пожалуйста.' },
        { role: 'assistant', content: `${text}\n\n${block(action)}`, docId: 't-multi', ...more }
      ]
      const edits = [{ original: 'а', suggestion: 'б', reason: '' }]
      const fields = { role: 'Смотритель маяка на северном берегу', appearance: 'Высокий, седой', speech: 'Говорит медленно, часто замолкает на полуслове' }
      const messages = [
        ...says('Предложил правки в диалоге.', { do: 'edit', edits }),
        ...says('Предложил правки в диалоге.', { do: 'edit', edits }, { done: { 0: { added: 5, missed: 1 } } }),
        {
          role: 'assistant',
          content:
            'В целом соответствует, но есть несколько расхождений:\n\n| Библия | Текст |\n|---|---|\n| Орден Пламенеющего Сердца | Орден Пламенного Сердца |\n| Энергетические массивы создают исключительно маги | Старый Ли утверждает, что простейшие доступны даже смертным |\n\n| Имя | Возраст | Дом | Стихия |\n|---|---|---|---|\n| Олег | 30 | Северный | Воля |'
        },
        ...says('Проверю главу.', { do: 'proofread' }, { done: { 0: { added: 0, missed: 0 } } }),
        ...says('Собрал карточку по тексту главы.', { do: 'card', kind: 'character', name: 'Капитан Олдридж', aliases: ['Старый Том'], fields }),
        ...says('Дополню карточку.', { do: 'card', kind: 'character', name: 'Борис', fields: { goal: 'Уехать за пролив' } }),
        ...says('Выберите формат и папку.', { do: 'export', format: 'epub' }),
        { role: 'assistant', content: '```leditor\n{"do":' }
      ]
      await page.locator('.tree__label', { hasText: /^Multi$/ }).first().click()
      await page.evaluate(([path, messages]) => window.api.workspace.saveChat(path, '', messages), [PROJECT, messages])
      await page.reload()
      await page.waitForSelector('.tree__label')
      await page.locator('.panel--right .dock__tab').first().click()
      await page.waitForSelector('.act')
      await wait(300)
      return '.panel--right'
    },
    async (audit) => {
      await page.locator('.chat__table').last().scrollIntoViewIfNeeded()
      await wait(80)
      await audit('chat-table', '.panel--right')
      const cards = page.locator('.act')
      for (let i = 0; i < (await cards.count()); i++) {
        await cards.nth(i).scrollIntoViewIfNeeded()
        await wait(80)
        await audit(`chat-actions-${i}`, '.panel--right')
      }
      await page.locator('.chat__icon-btn').first().click()
      await wait(200)
      await audit('chat-empty', '.panel--right')
    }
  ],
  [
    'chat-model-menu',
    async () => {
      await page.locator('.panel--right .dock__tab').first().click()
      await page.locator('.chat__model-btn').first().click()
      await wait(150)
      return '.panel--right'
    }
  ],
  [
    'chat-effort-menu',
    async () => {
      await page.locator('.panel--right .dock__tab').first().click()
      await page.locator('.chat__model-btn').nth(1).click()
      await wait(150)
      return '.panel--right'
    }
  ],
  [
    'chat-chatgpt-plan',
    // The ChatGPT plan profile made active: "Using ChatGPT plan · Manage usage".
    async () => {
      await page.locator('.panel--right .dock__tab').first().click()
      await page.locator('.chat__model-btn').first().click()
      await page.locator('.chat__model-item', { hasText: 'ChatGPT' }).click()
      await page.waitForSelector('.chat__plan')
      await wait(150)
      return '.panel--right'
    }
  ],
  [
    'ai-profile-chatgpt',
    // The profile editor for a ChatGPT plan profile (not signed in: no network).
    async () => {
      await command(LABELS.settings)
      await page.locator('.settings__nav-item', { hasText: t('settings.tabAi') }).click()
      await page.locator('.ai-list__item', { hasText: 'ChatGPT' }).locator('.ai-list__actions button').first().click()
      await page.waitForSelector('.ai-editor__account')
      await wait(150)
      return '.ai-editor'
    }
  ],
  [
    'ai-profile-chatgpt-signed-in',
    // The same editor once signed in: the account line and "Sign out" on one
    // row. The status answer is faked in the main process for this state only.
    async () => {
      await fakeChatgptStatus(true)
      await command(LABELS.settings)
      await page.locator('.settings__nav-item', { hasText: t('settings.tabAi') }).click()
      await page.locator('.ai-list__item', { hasText: 'ChatGPT' }).locator('.ai-list__actions button').first().click()
      await page.waitForSelector('.ai-editor__sub')
      await wait(150)
      return '.ai-editor'
    },
    async (audit) => {
      await audit('ai-profile-chatgpt-signed-in', '.ai-editor')
      await fakeChatgptStatus(false)
    }
  ],
  [
    'notes',
    async () => {
      await page.locator('.panel--right .dock__tab').nth(1).click()
      await wait(250)
      return '.panel--right'
    }
  ],
  ['board', async () => (await command(LABELS.board), null)],
  [
    'board-synopsis-edit',
    async () => {
      await command(LABELS.board)
      await page.locator('.board__synopsis').first().click()
      await page.locator('.board__synopsis-input').fill('Герой уходит из дома.\nВстреча на дороге.')
      await wait(150)
      return null
    }
  ],
  [
    'chat-of-a-work',
    // A chapter inside a folder: the strip above the chat names the work.
    async () => {
      await page.locator('.panel--right .dock__tab').first().click()
      await page.locator('.tree__label', { hasText: /^Target$/ }).click()
      await wait(400)
      return '.panel--right'
    }
  ],
  [
    'canvas',
    async () => (await openCanvas(), null),
    async (audit) => {
      await audit('canvas', null)
      const states = [
        ['shape', () => page.locator('[data-item=s1]').click({ force: true })],
        ['shape-line', () => page.locator('.canvas__options .cv-btn--drop').nth(1).click()],
        ['color', () => page.locator('.canvas__options .cv-swatch').first().click()],
        ['color-own', async () => {
          await page.locator('.canvas__options .cv-swatch').first().click()
          await page.locator('.cv-colors__row').last().click()
        }],
        ['note', () => page.locator('[data-item=n1]').click({ force: true })],
        ['arrange', async () => {
          await page.evaluate(() => document.querySelector('.canvas__stage').focus())
          await page.keyboard.press('Control+KeyA')
          await page.locator('.canvas__options .cv-btn--drop').last().click()
        }],
        ['settings', () => page.locator('.canvas__bar .cv-opt .cv-btn').last().click()],
        ['names', () => page.locator('.canvas__name-btn').click()],
        ['arrow', async () => {
          await page.evaluate(() => document.querySelector('.canvas__stage').focus())
          await page.keyboard.press('Escape')
          await page.keyboard.press('KeyL')
        }],
        ...[2, 5, 6, 8, 9].map((i) => [`tool-${i}`, () => page.locator('.cv-tool').nth(i).click()]),
        ['picker', () => page.locator('.cv-tool').nth(11).click()]
      ]
      for (const [name, enter] of states) {
        await enter()
        await wait(200)
        await audit(`canvas-${name}`, null)
        if (name === 'shape-line' || name.startsWith('color') || name === 'arrange' || name === 'settings' || name === 'names' || name === 'picker') await page.keyboard.press('Escape')
      }
      await page.locator('.cv-tool').first().click()
    }
  ],
  [
    'cards-window',
    async () => {
      await openCanvas()
      await page.locator('.canvas__bar > .cv-btn--text').last().click()
      await wait(400)
      return topModal()
    },
    async (audit) => {
      await audit('cards-window', await topModal())
      await page.locator('.quotes__toggle').first().click()
      await wait(100)
      await audit('cards-window-quotes', await topModal())
      await page.locator('.cards-win__acts .btn').first().click()
      await wait(250)
      await audit('cards-window-new', await topModal())
      await closeAll()
      await page.locator('.center-tabs__tab').first().click()
      await wait(500)
    }
  ],
  ['card-kinds', async () => (await command(LABELS.kinds), topModal())],
  ['cards-collect', async () => (await command(LABELS.collect), topModal())],
  ['combined', async () => (await command(LABELS.combined), null)],
  [
    'find-bar',
    async () => {
      await page.locator('.tree__label', { hasText: /^Long$/ }).first().click()
      await wait(500)
      await page.keyboard.press('Control+KeyF')
      await page.keyboard.type('абзац')
      await wait(400)
      return null
    },
    async (audit) => {
      await audit('find-bar', null)
      await page.keyboard.press('Control+KeyH')
      await wait(200)
      await audit('find-replace', null)
      await page.locator('.find__input').first().fill('нет такого')
      await wait(200)
      await audit('find-none', null)
      await page.keyboard.press('Escape')
      await page.locator('.tree__label', { hasText: /^Multi$/ }).first().click()
      await wait(400)
    }
  ],
  [
    'combined-find',
    async () => {
      await command(LABELS.combined)
      await page.keyboard.press('Control+KeyF')
      await page.keyboard.type('абзац')
      await wait(400)
      return null
    }
  ],
  [
    'start',
    async () => null,
    async (audit) => {
      const size = await page.evaluate(() => [innerWidth, innerHeight])
      const again = async (selector) => {
        await page.reload()
        await page.waitForSelector(selector, { timeout: 30_000 })
        await setWindowSize(...size)
        await wait(400)
      }
      const kept = await page.evaluate(() => {
        const key = 'book-editor.recentProjects'
        const last = localStorage.getItem('book-editor.lastProjectPath')
        const list = localStorage.getItem(key)
        const day = 86_400_000
        localStorage.setItem(key, JSON.stringify([
          ...JSON.parse(list),
          { path: 'E:\\Books\\Long.bookproj', title: 'Очень длинное название романа, которое никак не помещается в одну строку списка недавних проектов', openedAt: Date.now() - 3 * day },
          { path: 'Z:\\Рукописи\\Маяк.bookproj', title: 'Маяк', openedAt: Date.now() - 90 * day }
        ]))
        localStorage.removeItem('book-editor.lastProjectPath')
        return { last, list }
      })
      await again('.start__item.is-missing')
      await audit('start', null)
      await page.locator('.start__item').nth(1).hover()
      await page.screenshot({ path: path.join(WORK, `${size[0] > 1000 ? 'wide' : 'narrow'}-start-hover.png`) })
      await page.locator('.start__open').first().click()
      await page.waitForSelector('.tree__label')
      await page.locator('.toolbar__menu-btn').click()
      await page.locator('.toolbar__menu-item--more').hover()
      await audit('start-recent-menu', '.toolbar__menu')
      await page.keyboard.press('Escape')
      await page.evaluate(({ last, list }) => {
        localStorage.setItem('book-editor.lastProjectPath', last)
        localStorage.setItem('book-editor.recentProjects', list)
      }, kept)
      await again('.tree__label')
    }
  ],
  [
    'panels-zoomed',
    async () => null,
    async (audit) => {
      const zoom = async (delta) => {
        for (const side of ['left', 'right']) {
          await page.locator(`.panel--${side} .dock__body`).hover()
          await page.keyboard.down('Control')
          for (let i = 0; i < 3; i++) await page.mouse.wheel(0, delta)
          await page.keyboard.up('Control')
        }
        await wait(200)
      }
      await zoom(-100)
      await audit('panels-zoomed', null)
      await zoom(100)
    }
  ],
  [
    'dock-stacked',
    // The assistant put below the project tree, then back among the tabs.
    async () => {
      const box = await page.locator('.panel--left .dock__body').boundingBox()
      await page.locator('.panel--right .dock__tab').first().click()
      await page
        .locator('.panel--right .dock__tab')
        .first()
        .dragTo(page.locator('.panel--left .dock__body'), { targetPosition: { x: 100, y: box.height * 0.85 } })
      await page.waitForSelector('.panel--left .chat')
      await wait(200)
      return null
    },
    async (audit) => {
      await audit('dock-stacked', null)
      await page
        .locator('.panel--left .dock__group:last-child .dock__tab')
        .dragTo(page.locator('.panel--right .dock__tab').first(), { targetPosition: { x: 3, y: 10 } })
      await page.waitForSelector('.panel--right .chat')
    }
  ]
]

const findings = []
const looks = []
/** Runs: the themes at the normal size, then a small window (dark). */
const RUNS = [
  ...THEMES.map((theme) => ({ theme, size: [1280, 800], tag: theme })),
  ...(process.env.UI_NARROW === '0' ? [] : [{ theme: 'dark', size: [1000, 680], tag: 'narrow' }])
]
for (const { theme, size, tag } of RUNS) {
  await page.evaluate(async ([theme, language]) => {
    const s = await window.api.settings.get()
    await window.api.settings.set({
      ...s,
      theme,
      language,
      ai: {
        enabled: true,
        activeProfileId: 'a',
        profiles: [
          { id: 'a', name: 'google/gemma-4-27b-it', kind: 'openai', baseUrl: 'http://localhost:1/v1', model: 'gemma' },
          { id: 'b', name: 'Claude', kind: 'anthropic', baseUrl: '', model: 'claude' },
          { id: 'c', name: 'ChatGPT', kind: 'chatgpt-plan', baseUrl: '', model: '' }
        ],
        effort: 'balanced'
      }
    })
  }, [theme, LANG])
  await page.reload()
  await page.waitForSelector('.tree__label', { timeout: 30_000 })
  // After the reload: the app maximizes its window again when it is shown.
  await setWindowSize(...size)
  await wait(400)
  // AUDIT_INJECT_CSS: extra CSS, to check that the checks catch a known slip.
  if (process.env.AUDIT_INJECT_CSS) await page.addStyleTag({ content: process.env.AUDIT_INJECT_CSS })

  /**
   * Something is over it, so a click would only wait in vain. In view first:
   * what is scrolled away is not covered.
   */
  const covered = (el) =>
    el.evaluate((e) => {
      e.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      const r = e.getBoundingClientRect()
      const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return !!at && !e.contains(at) && !at.contains(e)
    })

  /** Lists opened already: the same one is on several screens. */
  const opened = new Set()
  /** Open every list on the screen: drawn by the app, in the window, closed by Escape alone. */
  const listChecks = async (name) => {
    const issues = []
    for (const el of await page.locator('select:visible:enabled').elementHandles()) {
      const about = await el.evaluate((s) => ({ key: `${s.className} ${[...s.options].slice(0, 4).map((o) => o.text).join('|')}`, at: `select.${s.className || s.parentElement.className}` }))
      if (opened.has(about.key)) continue
      if (await covered(el)) continue
      const say = (detail) => issues.push({ check: 'list', at: about.at, detail, level: 'error' })
      try {
        await el.click({ timeout: 1500 })
      } catch {
        // Something is over it in this state: another one shows it.
        continue
      }
      opened.add(about.key)
      await wait(120)
      const bad = await el.evaluate((s) => {
        if (!s.matches(':open')) return 'does not open in the page'
        const first = s.options[0].getBoundingClientRect()
        if (first.width === 0) return 'its options are not drawn in the page'
        if (first.left < 0 || first.right > innerWidth) return `out of the window: ${Math.round(first.left)}..${Math.round(first.right)}`
        const cs = getComputedStyle(s, '::picker(select)')
        const body = getComputedStyle(document.documentElement).getPropertyValue('--border-strong')
        return cs.borderRadius === '0px' || !body ? 'without the look of the menus' : null
      })
      if (bad) say(bad)
      await page.screenshot({ path: path.join(WORK, `${tag}-list-${opened.size}-${name.replace(/[^\p{L}\p{N}-]+/gu, '_')}.png`) })
      await page.keyboard.press('Escape')
      await wait(60)
      if (!(await el.evaluate((s) => s.isConnected))) {
        say('Escape closed more than the list')
        break
      }
      if (await el.evaluate((s) => s.matches(':open'))) say('Escape does not close it')
    }
    return issues
  }

  /** Press every button that opens something twice: open, and closed again. */
  const pressed = new Set()
  const toggleChecks = async (name) => {
    const issues = []
    // Something is open already: the next steps may count on it.
    if (await page.locator('button[aria-expanded=true]:visible:not(.quotes__toggle)').count()) return issues
    for (const el of await page.locator('button[aria-expanded=false]:visible:enabled').elementHandles()) {
      const at = await el.evaluate((b) => `button.${b.className} "${b.title || b.getAttribute('aria-label') || b.textContent}"`)
      if (pressed.has(at)) continue
      if (await covered(el)) continue
      const state = () => el.evaluate((b) => (b.isConnected ? b.getAttribute('aria-expanded') : 'gone'))
      const seen = []
      try {
        for (let i = 0; i < 2; i++) {
          await el.click({ timeout: 1000 })
          await wait(80)
          seen.push(await state())
        }
      } catch {
        // Covered in this state, or covered by what it opened.
        if (seen.length === 0) continue
        seen.push('covered')
      }
      pressed.add(at)
      if (seen.join() !== 'true,false') {
        issues.push({ check: 'toggle', at, detail: `pressed twice: ${seen.join(', then ')}; expected true, then false`, level: 'error' })
        await page.keyboard.press('Escape')
      }
    }
    return issues
  }

  const audit = async (name, rootSel) => {
    const out = await page.evaluate(runChecks, { rootSel, allow: ALLOW, words: WORDS })
    const issues = out.issues
    for (const l of out.looks) looks.push({ ...l, state: name, theme: tag })
    const shot = path.join(WORK, `${tag}-${name.replace(/[^\p{L}\p{N}-]+/gu, '_')}.png`)
    await page.screenshot({ path: shot })
    // Focus marks do not depend on the window size: checked in the themes.
    if (tag !== 'narrow' && rootSel?.startsWith('[data-audit-root]')) issues.push(...(await focusChecks(rootSel)))
    issues.push(...(await listChecks(name)), ...(await toggleChecks(name)))
    for (const e of consoleErrors) issues.push({ check: 'console-error', at: 'console', detail: e, level: 'error' })
    consoleErrors = []
    for (const i of issues) findings.push({ theme: tag, state: name, ...i })
    const errs = issues.filter((i) => i.level !== 'warn').length
    console.log(`${errs ? 'FAIL' : 'ok  '} ${tag} ${name}${errs ? ` (${errs})` : ''}`)
  }

  for (const [name, enter, sub] of STATES) {
    if (ONLY && !ONLY.test(name)) continue
    await openChapter()
    const rootSel = await enter()
    if (sub) await sub(audit)
    else await audit(name, rootSel)
    await closeAll()
  }
  console.log(`     ${tag}: ${opened.size} lists opened, ${pressed.size} buttons pressed twice`)
  if (process.env.UI_VERBOSE) for (const b of pressed) console.log(`       ${b}`)
}
await app.close()

// One kind of button, one look: the same class list rendered differently in
// two places is a slip in one of them. (Height in a small window may differ.)
const byKind = new Map()
for (const l of looks) {
  if (l.theme === 'narrow') continue
  if (!byKind.has(l.kind)) byKind.set(l.kind, new Map())
  const variants = byKind.get(l.kind)
  if (!variants.has(l.look)) variants.set(l.look, l)
}
for (const [kind, variants] of byKind) {
  if (variants.size < 2) continue
  findings.push({
    theme: 'all',
    state: [...new Set([...variants.values()].map((v) => v.state))].join(', '),
    check: 'variant-drift',
    level: 'error',
    at: `button.${kind}`,
    detail: [...variants.values()].map((v) => `${v.look} (${v.state}: ${v.at})`).join(' | ')
  })
}

// One line per distinct finding (the same slip in both themes is one slip).
const seen = new Map()
for (const f of findings) {
  const key = `${f.state} ${f.check} ${f.at} ${f.detail}`
  if (!seen.has(key)) seen.set(key, { ...f, themes: [f.theme] })
  else seen.get(key).themes.push(f.theme)
}
const all = [...seen.values()]
const errors = all.filter((f) => f.level !== 'warn')
const warnings = all.filter((f) => f.level === 'warn')
for (const f of errors) {
  console.log(`\n[${f.check}] ${f.state} (${f.themes.join(', ')})\n  ${f.at}\n  ${f.detail}`)
}
// Warnings: one line per kind of element, not per occurrence.
const warnGroups = new Map()
for (const f of warnings) {
  const key = `${f.check}  ${f.at.replace(/ "[^"]*"$/, '').split(' > ').slice(-2).join(' > ')}`
  if (!warnGroups.has(key)) warnGroups.set(key, { n: 0, detail: f.detail })
  warnGroups.get(key).n++
}
if (warnGroups.size) console.log('\nWarnings (not failing):')
for (const [key, g] of warnGroups) console.log(`  ${key}  ×${g.n}  ${g.detail}`)
fs.writeFileSync(path.join(WORK, 'findings.json'), JSON.stringify(all, null, 1))
console.log(`\n${errors.length} error(s), ${warnings.length} warning(s). Screenshots: ${WORK}`)
process.exit(errors.length ? 1 : 0)
