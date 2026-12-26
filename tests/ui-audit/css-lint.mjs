// Static checks of the renderer's CSS against the design scale — see README.md.
// Usage: node tests/ui-audit/css-lint.mjs      (no build needed; exit 1 on findings)
//
// The runtime audit (audit.mjs) sees only what one session renders; these
// rules hold for every line of CSS, including states it never opens.
// A deliberate exception: put `/* lint-allow: <rule> */` on the same line.
import * as fs from 'node:fs'
import * as path from 'node:path'

const REPO = path.resolve(import.meta.dirname, '../..')
const SRC = path.join(REPO, 'src/renderer/src')

/** Font sizes of the type scale, px. */
const FONT_SCALE = [11, 12, 13, 14, 15, 16, 18, 20, 24]
/**
 * Stacking layers, low to high. Values ≤ 10 order siblings inside one
 * component and are free; anything above must be one of these.
 */
const Z_LAYERS = {
  20: 'sticky parts of a panel',
  30: 'panel overlays (resizers, drop zones)',
  40: 'editor floating bars',
  50: 'floating toolbars and popovers',
  200: 'menus and dropdowns',
  300: 'toasts',
  1000: 'modal dialogs',
  1100: 'popovers inside modals'
}

const RULES = {
  'system-control': 'a control drawn by the system instead of the app',
  'color-literal': 'a color literal outside a variable: use a theme variable (var(--…))',
  'font-size': `font size off the scale (${FONT_SCALE.join('/')} px)`,
  'z-index': `z-index off the layers (${Object.keys(Z_LAYERS).join('/')}, or ≤ 10 inside a component)`,
  'radius': 'border-radius off the scale: use var(--radius-sm/--radius/--radius-lg/--radius-xl), 50% or 999px'
}

function* cssFiles(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) yield* cssFiles(p)
    else if (entry.name.endsWith('.css')) yield p
  }
}

/**
 * Controls whose windows and lists are drawn by the system. They look like
 * another program's, and no screenshot of the page shows them.
 */
const SYSTEM_CONTROLS = [
  [/<datalist\b/, 'a list of the system: use SuggestInput'],
  [/type=["'{]+(color|date|time|month|week|datetime-local)\b/, 'a picker of the system: use one of the app (ColorPicker for colors)'],
  [/(?<![\w.])(?:window\.)?(alert|prompt|confirm)\(['"`t]/, 'a dialog of the system: use ConfirmDialog']
]

function* sourceFiles(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) yield* sourceFiles(p)
    else if (/\.tsx?$/.test(entry.name)) yield p
  }
}

const findings = []
for (const file of sourceFiles(SRC)) {
  fs.readFileSync(file, 'utf8').split(/\r\n|\r|\n/).forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line) || line.includes('lint-allow: system-control')) return
    for (const [re, detail] of SYSTEM_CONTROLS) {
      if (re.test(line)) findings.push({ rule: 'system-control', at: `${path.relative(REPO, file).replaceAll('\\', '/')}:${i + 1}`, detail })
    }
  })
}
for (const file of cssFiles(SRC)) {
  const rel = path.relative(REPO, file).replaceAll('\\', '/')
  const lines = fs.readFileSync(file, 'utf8').split(/\r\n|\r|\n/)
  let inComment = false
  lines.forEach((raw, i) => {
    const allow = /lint-allow:\s*([\w-, ]+)/.exec(raw)?.[1].split(/[,\s]+/) ?? []
    // Strip comments (also across lines).
    let line = ''
    for (let j = 0; j < raw.length; j++) {
      if (inComment) {
        if (raw.startsWith('*/', j)) {
          inComment = false
          j++
        }
      } else if (raw.startsWith('/*', j)) {
        inComment = true
        j++
      } else line += raw[j]
    }
    const decl = /^\s*([-\w]+)\s*:\s*(.+?);?\s*$/.exec(line)
    if (!decl) return
    const [, prop, value] = decl
    const report = (rule, detail) => {
      if (!allow.includes(rule)) findings.push({ rule, at: `${rel}:${i + 1}`, detail: `${prop}: ${value}`, why: detail })
    }
    // Variables are where literals belong.
    if (prop.startsWith('--')) return

    if (/#[0-9a-fA-F]{3,8}\b/.test(value) || /\b(rgb|hsl)a?\(\s*\d/.test(value) && !/shadow|gradient|mask/.test(prop + value)) {
      report('color-literal')
    }
    if (prop === 'font-size') {
      const px = /^([\d.]+)px$/.exec(value.trim())
      if (px && !FONT_SCALE.includes(Number(px[1]))) report('font-size')
    }
    if (prop === 'z-index') {
      const z = Number(value.replace('!important', '').trim())
      if (Number.isFinite(z) && z > 10 && !(z in Z_LAYERS)) report('z-index')
    }
    if (prop === 'border-radius') {
      for (const part of value.split(/\s+/)) {
        const px = /^([\d.]+)px$/.exec(part)
        if (px && ![0, 1, 2, 999].includes(Number(px[1]))) report('radius')
      }
    }
  })
}

for (const f of findings) console.log(`[${f.rule}] ${f.at}  ${f.detail}`)
const byRule = Object.groupBy(findings, (f) => f.rule)
console.log(
  `\n${findings.length} finding(s)` +
    (findings.length ? ': ' + Object.entries(byRule).map(([r, l]) => `${r} ${l.length}`).join(', ') : '')
)
for (const r of Object.keys(byRule)) console.log(`  ${r}: ${RULES[r]}`)
process.exit(findings.length ? 1 : 0)
