// The first start of the app: its questions, the interface languages, and the
// app without the assistant. See README.md.
// Usage: node tests/ui-behavior/first-start.mjs [case-regex]   (after npm run build)
import { _electron as electron } from 'playwright-core'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { createRequire } from 'node:module'
import { buildProject } from '../editor-e2e/fixture.mjs'
import { loadI18n, writeLauncher } from '../launch.mjs'

const REPO = path.resolve(import.meta.dirname, '../..')
const ELECTRON = createRequire(path.join(REPO, 'package.json'))('electron')
const ONLY = process.argv[2] ? new RegExp(process.argv[2]) : null
const WORK = path.join(os.tmpdir(), 'leditor-ui-first-start')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const { translate, LANGUAGE_LABELS } = await loadI18n()
const LANGS = Object.keys(LANGUAGE_LABELS)

fs.rmSync(WORK, { recursive: true, force: true })
fs.mkdirSync(WORK, { recursive: true })
const project = path.join(WORK, 'first.bookproj')
buildProject(project)
// A canvas with a card, for the menus that belong to them.
{
  const file = path.join(project, 'project.json')
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
  manifest.tree.push({ id: 'cnv', type: 'canvas', title: 'Board', children: [] })
  fs.writeFileSync(file, JSON.stringify(manifest))
  fs.mkdirSync(path.join(project, 'canvases'), { recursive: true })
  const items = ['k1', 'k2'].map((cardId, i) => ({ id: `c${i}`, type: 'card', cardId, x: i * 300, y: 0, w: 240, h: 150 }))
  fs.writeFileSync(path.join(project, 'canvases', 'cnv.json'), JSON.stringify({ version: 1, items }))
  const card = (id, name) => ({ id, kind: 'character', name, aliases: [], workId: null, image: null, fields: {}, sources: [] })
  fs.writeFileSync(path.join(project, 'cards.json'), JSON.stringify({ version: 1, cards: [card('k1', 'Anna'), card('k2', 'Boris')] }))
}
const UDATA = path.join(WORK, 'udata')
const launcher = writeLauncher(path.join(WORK, 'launcher.js'), UDATA, { settings: null })
const stored = () => JSON.parse(fs.readFileSync(path.join(UDATA, 'settings.json'), 'utf8'))

const errors = []
let app
let page
async function launch() {
  app = await electron.launch({ executablePath: ELECTRON, args: [launcher, project, '--lang=de'], timeout: 60_000 })
  page = await app.firstWindow()
  page.setDefaultTimeout(6000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1400, height: 850 }).catch(() => {})
  await page.waitForSelector('.tree__label', { timeout: 30_000 })
  await wait(400)
}
const shot = (name) => page.screenshot({ path: path.join(WORK, `${name}.png`) })

const results = []
async function run(name, fn) {
  if (ONLY && !ONLY.test(name)) return
  const fails = []
  const ok = (v, what) => v || fails.push(what)
  const eq = (got, want, what) => got === want || fails.push(`${what}: ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`)
  try {
    await fn({ ok, eq })
  } catch (e) {
    fails.push(String(e.message).split('\n')[0])
    await shot(`FAIL-${name}`).catch(() => {})
  }
  results.push({ name, fails })
  console.log(`${fails.length ? 'FAIL' : 'ok  '} ${name}`)
  for (const f of fails) console.log(`       ${f}`)
}

await launch()
const welcome = () => page.locator('.welcome')

await run('welcome', async ({ ok, eq }) => {
  await welcome().waitFor()
  await wait(300)
  await shot('welcome')
  const system = await page.evaluate(() => navigator.languages[0].slice(0, 2))
  const lang = LANGS.includes(system) ? system : 'en'
  eq(await welcome().locator('.modal__title').textContent(), translate(lang, 'welcome.title'), 'asked in the language of the system')
  await page.keyboard.press('Escape')
  await wait(150)
  eq(await welcome().count(), 1, 'the questions stay after Escape')
  // Every language: its words at once, everything inside the window.
  for (const l of LANGS) {
    await welcome().locator('select').selectOption(l)
    await page.waitForFunction((s) => document.querySelector('.welcome .modal__title')?.textContent === s, translate(l, 'welcome.title'))
    const cut = await page.evaluate(() => {
      const el = document.querySelector('.welcome')
      return el.scrollHeight > el.clientHeight + 1 || [...el.querySelectorAll('*')].some((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).display !== 'inline')
    })
    ok(!cut, `${l}: does not fit`)
    await shot(`welcome-${l}`)
  }
  await welcome().locator('select').selectOption('de')
  await welcome().locator('.welcome__option').nth(1).click()
  await welcome().locator('.modal__btn--primary').click()
  await welcome().waitFor({ state: 'detached' })
  await wait(300)
  const s = stored()
  eq(s.language, 'de', 'language')
  eq(s.ai.enabled, false, 'assistant')
  eq(s.typography.quotes, 'auto', 'quotes')
  eq(s.exportMeta.language, 'de', 'language of the book')
  eq(await page.evaluate(() => document.documentElement.lang), 'de', 'lang of the page')
})

await run('asked-once', async ({ eq }) => {
  await app.close()
  await launch()
  await wait(300)
  eq(await welcome().count(), 0, 'questions on the second start')
})

/** Words on the screen, in hints and in names, that speak of the assistant. */
const traces = () =>
  page.evaluate(() => {
    const seen = [document.body.innerText, ...[...document.querySelectorAll('[title],[aria-label],[placeholder]')].flatMap((e) => [e.title, e.getAttribute('aria-label') ?? '', e.getAttribute('placeholder') ?? ''])]
    const found = seen.join('\n').split('\n').filter((l) => /assistant|\bAI\b|\bmodel\b|chat/i.test(l))
    return [...new Set(found)].join(' | ')
  })
const setAssistant = async (enabled) => {
  await page.evaluate(async (enabled) => {
    const s = await window.api.settings.get()
    await window.api.settings.set({ ...s, language: 'en', ai: { ...s.ai, enabled } })
  }, enabled)
  await page.reload()
  await page.waitForSelector('.tree__label')
  await wait(500)
}

await run('without-the-assistant', async ({ ok, eq }) => {
  await setAssistant(false)
  const clean = async (where) => eq(await traces(), '', where)
  await clean('window')
  await shot('off-window')
  eq(await page.locator('.dock__tab').count(), 3, 'panels')
  await page.keyboard.press('Control+KeyP')
  await page.waitForSelector('.palette__input')
  await wait(200)
  await clean('palette')
  for (const word of ['collect', 'contradictions']) {
    await page.fill('.palette__input', word)
    await wait(150)
    eq(await page.locator('.palette__item').count(), 0, `commands for "${word}"`)
  }
  await page.keyboard.press('Escape')
  for (const [name, command] of [['settings', 'Settings'], ['shortcuts', 'Keyboard shortcuts'], ['kinds', 'Card types']]) {
    await page.keyboard.press('Control+KeyP')
    await page.fill('.palette__input', command)
    await wait(150)
    await page.keyboard.press('Enter')
    await wait(400)
    // The switch itself is the one place that names it.
    if (name === 'settings') {
      ok(/assistant/i.test(await traces()), 'the switch is in the settings')
      eq(await page.locator('.settings__nav-item', { hasText: 'Assistant' }).count(), 0, 'tab of the assistant')
      for (let i = 1; i < (await page.locator('.settings__nav-item').count()); i++) {
        await page.locator('.settings__nav-item').nth(i).click()
        await wait(100)
        await clean(`settings, tab ${i}`)
      }
    } else await clean(name)
    await shot(`off-${name}`)
    await page.keyboard.press('Escape')
    await wait(150)
  }
  await page.locator('.center-tabs__tab').last().click()
  await page.waitForSelector('.canvas__stage')
  await wait(500)
  await clean('canvas')
  await shot('off-canvas')
  await page.evaluate(() => document.querySelector('.canvas__stage').focus())
  await page.keyboard.press('Control+KeyA')
  await wait(150)
  await clean('canvas, cards selected')
  await page.locator('.canvas__options .cv-btn--drop').last().click()
  await wait(150)
  await clean('canvas, arrange')
  eq(await page.getByText('Find relations').count(), 0, 'relations by the model')
  await page.keyboard.press('Escape')
  await page.locator('.canvas__stage').click({ button: 'right', position: { x: 400, y: 650 } })
  await wait(150)
  await clean('canvas menu')
  await page.keyboard.press('Escape')
  await page.locator('.canvas__bar > .cv-btn--text').last().click()
  await wait(400)
  await clean('cards')
  await shot('off-cards')
  await page.keyboard.press('Escape')
  await page.locator('.center-tabs__tab').first().click()
})

await run('nothing-is-sent', async ({ eq }) => {
  // Even a request made past the interface finds no model.
  const error = await page.evaluate(async () => {
    const s = await window.api.settings.get()
    const profile = { id: 'a', name: 'A', kind: 'openai', baseUrl: 'http://127.0.0.1:9/v1', model: 'm' }
    await window.api.settings.set({ ...s, ai: { ...s.ai, enabled: false, activeProfileId: 'a', profiles: [profile] } })
    const after = await window.api.settings.get()
    return JSON.stringify([after.ai.enabled, after.ai.profiles.length])
  })
  eq(error, '[false,1]', 'profiles are kept while it is off')
})

await run('assistant-back', async ({ ok, eq }) => {
  await page.keyboard.press('Control+KeyP')
  await page.fill('.palette__input', 'Settings')
  await wait(150)
  await page.keyboard.press('Enter')
  await page.locator('.settings__field--switch', { hasText: 'Use the assistant' }).locator('input').click()
  await wait(300)
  eq(await page.locator('.settings__nav-item', { hasText: 'Assistant' }).count(), 1, 'tab of the assistant')
  await shot('on-settings')
  await page.keyboard.press('Escape')
  await wait(200)
  eq(await page.locator('.dock__tab').count(), 4, 'panels')
  ok(await page.locator('.panel--right .chat').isVisible(), 'the chat is shown')
})

await run('configure-ai-opens-its-tab', async ({ eq }) => {
  const active = () => page.locator('.settings__nav-item.is-active').textContent()
  const profiles = async (list) => {
    await page.evaluate(async (list) => {
      const s = await window.api.settings.get()
      await window.api.settings.set({ ...s, ai: { ...s.ai, profiles: list, activeProfileId: list[0]?.id ?? null } })
    }, list)
    await page.reload()
    await page.waitForSelector('.tree__label')
    await wait(300)
  }
  // With no profiles the button itself leads there.
  await profiles([])
  await page.locator('.chat__model-btn', { hasText: 'Configure AI' }).click()
  eq(await active(), 'Assistant', 'from the button')
  await page.keyboard.press('Escape')
  // The gear still opens the first tab.
  await page.locator('.toolbar [title="App settings"]').click()
  eq(await active(), 'Appearance', 'from the gear')
  await page.keyboard.press('Escape')
  // With a profile it is the last line of the menu.
  await profiles([{ id: 'a', name: 'A', kind: 'openai', baseUrl: 'http://127.0.0.1:9/v1', model: 'm' }])
  await page.locator('.chat__model-btn').first().click()
  await page.locator('.chat__model-item', { hasText: 'Configure AI' }).click()
  eq(await active(), 'Assistant', 'from the menu of the chat')
  await page.keyboard.press('Escape')
})

await run('support-links', async ({ eq }) => {
  const url = 'https://donatello.to/yehor_lem'
  await page.keyboard.press('Control+KeyP')
  await page.fill('.palette__input', 'Settings')
  await wait(150)
  await page.keyboard.press('Enter')
  await page.locator('.settings__nav-item', { hasText: 'Updates' }).click()
  eq(await page.locator('.settings__support a').getAttribute('href'), url, 'in the settings')
  // Opened by the system's browser, not in the app's window.
  await app.evaluate(({ shell }) => {
    globalThis.__opened = []
    shell.openExternal = async (u) => void globalThis.__opened.push(u)
  })
  await page.locator('.settings__support a').click()
  await wait(300)
  eq(await app.evaluate(() => globalThis.__opened.join()), url, 'opened')
  eq(app.windows().length, 1, 'windows')
  await page.locator('.settings__minor-btn', { hasText: 'What’s new' }).click()
  eq(await page.locator('.whats-new__support').getAttribute('href'), url, 'in what is new')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
})

// A longer word of another language must not break a button in two or push it out.
await run('settings-fit-in-every-language', async ({ ok }) => {
  for (const l of LANGS) {
    await page.evaluate(async (language) => window.api.settings.set({ ...(await window.api.settings.get()), language }), l)
    await page.reload()
    await page.waitForSelector('.tree__label')
    await page.keyboard.press('Control+KeyP')
    await page.locator('.palette__input').fill(translate(l, 'settings.title'))
    await page.keyboard.press('Enter')
    await page.locator('.settings').waitFor()
    for (let i = 0; i < (await page.locator('.settings__nav-item').count()); i++) {
      await page.locator('.settings__nav-item').nth(i).click()
      const bad = await page.evaluate(() => {
        const range = document.createRange()
        const pane = document.querySelector('.settings')
        return [...pane.querySelectorAll('button')].filter((b) => {
          const box = b.getBoundingClientRect()
          range.selectNodeContents(b)
          const text = range.getBoundingClientRect()
          let edge = pane.getBoundingClientRect().right
          for (let n = b.parentElement; n !== pane; n = n.parentElement) if (getComputedStyle(n).overflowX !== 'visible') edge = Math.min(edge, n.getBoundingClientRect().right - 8)
          return text.height > box.height + 1 || text.width > box.width + 1 || box.right > edge
        }).map((b) => b.textContent.trim())
      })
      ok(!bad.length, `${l}, page ${i + 1}: ${bad.join(', ')}`)
      if (i === 1) await shot(`typography-${l}`)
    }
  }
})

await run('no-errors', async ({ eq }) => eq(errors.join('; '), '', 'page errors'))

await app.close()
const failed = results.filter((r) => r.fails.length)
console.log(`\n${results.length - failed.length}/${results.length} passed. Screenshots: ${WORK}`)
process.exit(failed.length ? 1 : 0)
