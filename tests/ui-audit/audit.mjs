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

const REPO = path.resolve(import.meta.dirname, '../..')
const require = createRequire(path.join(REPO, 'package.json'))
const ELECTRON = require('electron')
const ONLY = process.argv[2] ? new RegExp(process.argv[2]) : null
const THEMES = (process.env.UI_THEMES ?? 'dark,light').split(',')

const WORK = path.join(os.tmpdir(), 'leditor-ui-audit')
const PROJECT = path.join(WORK, 'Audit.bookproj')
fs.rmSync(WORK, { recursive: true, force: true })
fs.mkdirSync(WORK, { recursive: true })
buildProject(PROJECT)
fs.writeFileSync(
  path.join(WORK, 'launcher.js'),
  `const { app } = require('electron'); app.setPath('userData', ${JSON.stringify(path.join(WORK, 'udata'))}); require(${JSON.stringify(path.join(REPO, 'out/main/index.js'))});\n`
)

// Russian: the longest strings of the three languages.
const LABELS = {
  settings: 'Настройки',
  shortcuts: 'Горячие клавиши',
  export: 'Экспорт',
  backups: 'Резервные копии',
  stats: 'Статистика',
  board: 'Доска карточек',
  combined: 'Показать одной страницей'
}

/**
 * Known, intentional exceptions: [check, selector the element matches].
 * Keep this short — every entry is a place the checks do not look at.
 */
const ALLOW = [
  // The editor's own text (user content, not UI).
  ['*', '.ProseMirror *'],
  ['*', '.combined__page *'],
  ['*', '.chat__bubble *']
]

// ------------------------------------------------------------------ checks --
// Runs in the page. `rootSel` limits the audit to the open dialog/popover.
async function runChecks({ rootSel, allow }) {
  const root = (rootSel && document.querySelector(rootSel)) || document.body
  const issues = []
  const allowed = (check, el) =>
    allow.some(([c, sel]) => (c === '*' || c === check) && el.matches(sel))
  const report = (check, el, detail) => {
    if (allowed(check, el)) return
    issues.push({ check, at: describe(el), detail })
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
      if (cs.appearance !== 'none') report('native-select', el, 'system arrow, not the app chevron')
      const text = el.selectedOptions[0]?.textContent ?? ''
      canvas.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
      // A system arrow sits beside the padding; ours is drawn inside it.
      const arrow = cs.appearance === 'none' ? 0 : 18
      const need = canvas.measureText(text).width + px(cs.paddingLeft) + px(cs.paddingRight) + arrow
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

async function closeAll() {
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Escape')
    await wait(120)
  }
  await page.evaluate(() =>
    document.querySelectorAll('[data-audit-root]').forEach((e) => e.removeAttribute('data-audit-root'))
  )
}

async function openChapter() {
  await page.locator('.tree__label').nth(1).click()
  await wait(400)
}

/** name → how to get there; returns the root selector to audit (null = whole window). */
const STATES = [
  ['main', async () => null],
  [
    'appearance-popover',
    async () => {
      await page.locator('.fmt__btn--wide').last().click()
      await wait(200)
      return '.appearance'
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
  ['stats', async () => (await command(LABELS.stats), topModal())],
  ['backups', async () => (await command(LABELS.backups), topModal())],
  ...['Word', 'EPUB', 'FB2'].map((format) => [
    `export-${format.toLowerCase()}`,
    async () => {
      await command(LABELS.export)
      await page.locator('.export__format', { hasText: format }).click()
      await wait(150)
      return topModal()
    }
  ]),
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
      }
    }
  ],
  [
    'chat-model-menu',
    async () => {
      await page.locator('.panel--right .dock__tab').first().click()
      await page.locator('.chat__model-btn').click()
      await wait(150)
      return '.panel--right'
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
  ['combined', async () => (await command(LABELS.combined), null)]
]

const findings = []
for (const theme of THEMES) {
  await page.evaluate(async (theme) => {
    const s = await window.api.settings.get()
    await window.api.settings.set({
      ...s,
      theme,
      language: 'ru',
      ai: {
        activeProfileId: 'a',
        profiles: [
          { id: 'a', name: 'google/gemma-4-27b-it', kind: 'openai', baseUrl: 'http://localhost:1/v1', model: 'gemma' },
          { id: 'b', name: 'Claude', kind: 'anthropic', baseUrl: '', model: 'claude' }
        ]
      }
    })
  }, theme)
  await page.reload()
  await page.waitForSelector('.tree__label', { timeout: 30_000 })
  await wait(400)
  // AUDIT_INJECT_CSS: extra CSS, to check that the checks catch a known slip.
  if (process.env.AUDIT_INJECT_CSS) await page.addStyleTag({ content: process.env.AUDIT_INJECT_CSS })

  const audit = async (name, rootSel) => {
    const issues = await page.evaluate(runChecks, { rootSel, allow: ALLOW })
    const shot = path.join(WORK, `${theme}-${name.replace(/[^\p{L}\p{N}-]+/gu, '_')}.png`)
    await page.screenshot({ path: shot })
    for (const i of issues) findings.push({ theme, state: name, ...i })
    console.log(`${issues.length ? 'FAIL' : 'ok  '} ${theme} ${name}${issues.length ? ` (${issues.length})` : ''}`)
  }

  for (const [name, enter, sub] of STATES) {
    if (ONLY && !ONLY.test(name)) continue
    await openChapter()
    const rootSel = await enter()
    if (sub) await sub(audit)
    else await audit(name, rootSel)
    await closeAll()
  }
}
await app.close()

// One line per distinct finding (the same slip in both themes is one slip).
const seen = new Map()
for (const f of findings) {
  const key = `${f.state} ${f.check} ${f.at} ${f.detail}`
  if (!seen.has(key)) seen.set(key, { ...f, themes: [f.theme] })
  else seen.get(key).themes.push(f.theme)
}
for (const f of seen.values()) {
  console.log(`\n[${f.check}] ${f.state} (${f.themes.join(', ')})\n  ${f.at}\n  ${f.detail}`)
}
fs.writeFileSync(path.join(WORK, 'findings.json'), JSON.stringify([...seen.values()], null, 1))
console.log(`\n${seen.size} finding(s). Screenshots: ${WORK}`)
process.exit(seen.size ? 1 : 0)
