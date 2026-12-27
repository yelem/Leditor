// The whole way of an update on macOS, with packaged apps: the old version
// finds the new one on a local server, refuses a damaged disk image, downloads
// a good one, opens it and quits; the new version taken from the image starts.
// Usage: node tests/mac/update.mjs <old .app> <folder with latest-mac.yml and the .dmg> <new version>
// The old app must be built with MAIN_VITE_MAC_FEED=http://127.0.0.1:8123/
import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'

const [OLD, FEED, VERSION] = process.argv.slice(2)
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'leditor-mac-update-'))
const SHOTS = path.join('dist', 'mac-test-shots')
const DATA = path.join(WORK, 'data')
fs.mkdirSync(DATA, { recursive: true })
fs.mkdirSync(SHOTS, { recursive: true })
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ welcomed: true, language: 'en' }))
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8' })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

let damaged = true
const server = http.createServer((req, res) => {
  const file = path.join(FEED, path.basename(new URL(req.url, 'http://x').pathname))
  if (!fs.existsSync(file)) return void res.writeHead(404).end()
  if (file.endsWith('.dmg') && damaged) return void res.end(Buffer.alloc(5_000_000))
  fs.createReadStream(file).pipe(res)
})
await new Promise((r) => server.listen(8123, '127.0.0.1', r))

const start = async (app) => {
  // What is on the screen, and where the app waits, if it does not come up.
  const late = setTimeout(() => {
    try {
      run('screencapture', '-x', path.join(SHOTS, 'stuck.png'))
      run('sample', 'Leditor', '2', '-mayDie', '-file', path.join(SHOTS, 'stuck.txt'))
    } catch (err) {
      console.log(String(err))
    }
  }, 30_000)
  const e = await electron.launch({ executablePath: path.join(app, 'Contents/MacOS/Leditor'), args: [`--user-data-dir=${DATA}`], timeout: 60_000 })
  clearTimeout(late)
  const page = await e.firstWindow()
  page.setDefaultTimeout(60_000)
  return { e, page }
}
const quarantined = (p) => run('xattr', '-r', p).includes('com.apple.quarantine')

const before = new Set(fs.readdirSync('/Volumes'))
const { e, page } = await start(OLD)
const dialog = page.locator('.whats-new')
const main = dialog.locator('.modal__btn--primary')
await dialog.waitFor()
assert.equal(await dialog.locator('.modal__title').textContent(), `Version ${VERSION} is out`)
await page.screenshot({ path: path.join(SHOTS, '1-found.png') })
console.log('ok   the update is found')

await main.click()
await dialog.locator('[role=alert]').waitFor()
assert.match(await dialog.locator('[role=alert]').textContent(), /checksum/)
await page.screenshot({ path: path.join(SHOTS, '2-damaged.png') })
console.log('ok   a damaged image is refused')

damaged = false
await main.click()
await main.filter({ hasText: 'Close and open' }).waitFor()
await page.screenshot({ path: path.join(SHOTS, '3-downloaded.png') })
const image = path.join(DATA, 'updates', `Leditor-${VERSION}.dmg`)
assert.ok(fs.existsSync(image))
assert.ok(!quarantined(image), 'the image is not quarantined')
console.log('ok   downloaded, checked, not quarantined')

const closed = new Promise((r) => e.on('close', r))
await main.click().catch(() => undefined)
await Promise.race([closed, wait(30_000).then(() => assert.fail('the app did not quit'))])
let volume
for (let i = 0; i < 60 && !volume; i++) {
  volume = fs.readdirSync('/Volumes').find((v) => !before.has(v))
  if (!volume) await wait(1000)
}
assert.ok(volume, 'the image is mounted')
const mounted = path.join('/Volumes', volume)
assert.ok(fs.readdirSync(mounted).includes('Applications'), 'with a link to Applications')
console.log('ok   the app quit, the image is open')

const fresh = path.join(WORK, 'Leditor.app')
run('ditto', path.join(mounted, 'Leditor.app'), fresh)
run('codesign', '--verify', '--deep', '--strict', fresh)
assert.ok(!quarantined(fresh), 'the new app is not quarantined')
const next = await start(fresh)
assert.equal(await next.e.evaluate(({ app }) => app.getVersion()), VERSION)
await wait(1500)
assert.deepEqual(fs.readdirSync(path.join(DATA, 'updates')), [], 'the image is removed after the update')
await next.page.screenshot({ path: path.join(SHOTS, '4-updated.png') })
console.log('ok   the new version starts and cleans up')
await next.e.close()
run('hdiutil', 'detach', mounted, '-force')
server.close()
process.exit(0)
