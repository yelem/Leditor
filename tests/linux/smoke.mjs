// The packaged app on Linux: it starts with its sandbox on, opens a project,
// saves what is typed and shows it after a restart.
// Usage: node tests/linux/smoke.mjs <executable> [folder for screenshots]
// Needs a display (xvfb-run) and must not run as root (Chromium's sandbox).
import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { buildProject } from '../editor-e2e/fixture.mjs'

const [EXE, SHOTS = 'dist/linux-test-shots'] = process.argv.slice(2)
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'leditor-linux-'))
const DATA = path.join(WORK, 'data')
const PROJECT = path.join(WORK, 'Book.bookproj')
fs.mkdirSync(DATA, { recursive: true })
fs.mkdirSync(SHOTS, { recursive: true })
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ welcomed: true, language: 'en', autoUpdate: { enabled: false } }))
buildProject(PROJECT)

const start = async () => {
  const app = await electron.launch({ executablePath: EXE, args: [`--user-data-dir=${DATA}`, PROJECT], timeout: 40_000 })
  const page = await app.firstWindow()
  page.setDefaultTimeout(15_000)
  await page.waitForSelector('.tree__label')
  await page.locator('.tree__label', { hasText: /^E1$/ }).first().click()
  await page.waitForFunction(() => document.querySelector('.editor__doc-title')?.textContent === 'E1')
  return { app, page }
}

const first = await start()
const args = await first.app.evaluate(() => process.argv.concat(process.execArgv))
assert.ok(!args.includes('--no-sandbox'), 'started without the sandbox')
await first.page.click('.ProseMirror')
await first.page.keyboard.type('Saved on "Linux"')
await first.page.screenshot({ path: path.join(SHOTS, 'editor.png') })
const typed = await first.page.locator('.ProseMirror').textContent()
await first.app.close()
console.log('ok   started, typed, closed')

const second = await start()
await second.page.waitForFunction((t) => document.querySelector('.ProseMirror')?.textContent === t, typed)
await second.app.close()
console.log('ok   the text is there after a restart')
