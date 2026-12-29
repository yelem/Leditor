// Checks the built page in a real browser: npm run test:site
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { serve } from '../../demo/tests/serve.mjs'

const server = await serve()
const URL = server.home
const browser = await chromium.launch({ channel: process.env.DEMO_BROWSER ?? 'chrome' })
const troubles = []

async function open(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1349, height: 744 }, deviceScaleFactor: 1.25, locale: 'en-US', ...options })
  const page = await context.newPage()
  page.on('console', (m) => m.type() === 'error' && troubles.push(m.text()))
  page.on('pageerror', (e) => troubles.push(e.message))
  page.on('request', (r) => !/^(http:\/\/127\.0\.0\.1|blob:|data:)/.test(r.url()) && troubles.push(`outside request ${r.url()}`))
  await page.goto(URL)
  return { page, demo: page.frameLocator('#screen iframe') }
}
const ready = ({ demo }) => demo.locator('.ProseMirror').first().waitFor()
const settings = (demo) => demo.getByRole('button', { name: /settings/i }).first()

const checks = {
  'the page does not scroll by itself when the program loads': async () => {
    const it = await open()
    await ready(it)
    await it.page.waitForTimeout(800)
    assert.equal(await it.page.evaluate(() => scrollY), 0)
  },
  'the wheel moves the page over the program until a click inside': async () => {
    const it = await open()
    await ready(it)
    await it.page.mouse.move(650, 600)
    await it.page.mouse.wheel(0, 200)
    await it.page.waitForFunction(() => scrollY > 100)
    const before = await it.page.evaluate(() => scrollY)
    await it.page.mouse.click(650, 420)
    await it.page.mouse.wheel(0, 120)
    await it.page.waitForTimeout(400)
    assert.equal(await it.page.evaluate(() => scrollY), before)
  },
  'Settings open at once and nothing trembles': async () => {
    const it = await open()
    await ready(it)
    await settings(it.demo).click()
    await it.demo.locator('.settings').waitFor()
    await it.page.waitForTimeout(400)
    await it.page.mouse.move(700, 600)
    await it.page.waitForTimeout(200)
    const box = await it.page.locator('#screen').boundingBox()
    const clip = { x: box.x, y: box.y + 45, width: box.width - 60, height: 744 - box.y - 45 }
    const first = await it.page.screenshot({ clip })
    for (let i = 0; i < 6; i++) {
      await it.page.waitForTimeout(350)
      assert.ok(first.equals(await it.page.screenshot({ clip })), `the picture changed by itself, look ${i + 1}`)
    }
  },
  'the program stands on whole pixels': async () => {
    const it = await open({ viewport: { width: 1440, height: 900 } })
    await ready(it)
    const box = await it.page.locator('#screen').boundingBox()
    assert.deepEqual([box.x % 1, box.y % 1], [0, 0], JSON.stringify(box))
  },
  'the download button leads to the downloads on a fresh page': async () => {
    const it = await open()
    await it.page.getByRole('link', { name: 'Other systems' }).click()
    await it.page.waitForTimeout(1500)
    const { y } = await it.page.locator('#download h2').boundingBox()
    assert.ok(y >= 0 && y < 300, `the heading is at ${y}`)
  },
  'full window and back keep the text': async () => {
    const it = await open()
    await ready(it)
    await it.demo.locator('.ProseMirror p').first().click()
    await it.page.keyboard.type('Purring. ')
    await it.page.locator('#full').click()
    const box = await it.page.locator('#app').boundingBox()
    assert.deepEqual([box.x, box.y, box.width, box.height], [0, 0, 1349, 744])
    await it.demo.getByText('Purring.').first().waitFor()
    await it.page.locator('#full').click()
    await it.demo.getByText('Purring.').first().waitFor()
  },
  'starting over asks first when something was written': async () => {
    const it = await open()
    await ready(it)
    await it.demo.locator('.ProseMirror p').first().click()
    await it.page.keyboard.type('Purring. ')
    await it.page.waitForTimeout(1500)
    let asked = 0
    it.page.on('dialog', (d) => { asked++; void d.accept() })
    await it.page.locator('#again').click()
    await it.page.waitForTimeout(500)
    await ready(it)
    assert.equal(asked, 1)
    assert.equal(await it.demo.getByText('Purring.').count(), 0)
  },
  'links lead to places that exist': async () => {
    const it = await open()
    const lost = await it.page.evaluate(() => [...document.querySelectorAll('a[href^="#"]')].map((a) => a.hash).filter((h) => h && !document.querySelector(h)))
    assert.deepEqual(lost, [])
    const files = await it.page.locator('[data-file]').evaluateAll((all) => all.map((a) => a.href))
    assert.equal(files.length, 4)
    for (const file of files) assert.match(file, /releases\/download\/v\d+\.\d+\.\d+\/leditor-\d/)
  },
  'the privacy page opens from the first one and leads back': async () => {
    const it = await open()
    await it.page.locator('footer a', { hasText: 'Privacy' }).click()
    await it.page.locator('h1', { hasText: 'Privacy' }).waitFor()
    assert.ok(await it.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await it.page.locator('.brand').click()
    await it.page.locator('.intro').waitFor()
  },
  'a film without an address is not shown': async () => {
    const it = await open()
    const seen = await it.page.evaluate(() =>
      [...document.querySelectorAll('.film')].filter((f) => !f.dataset.youtube && f.offsetHeight > 0).length
    )
    assert.equal(seen, 0)
  },
  'the guide marks the topic being read': async () => {
    const it = await open()
    await it.page.locator('.topics a[href="#cards"]').click()
    await it.page.waitForFunction(() => document.querySelector('.topics [aria-current]')?.hash === '#cards')
  },
  'every picture loads, nothing is wider than the screen': async () => {
    for (const width of [360, 768, 1024, 1920]) {
      const it = await open({ viewport: { width, height: 800 } })
      await it.page.evaluate(() => document.querySelectorAll('img').forEach((i) => (i.loading = 'eager')))
      await it.page.waitForFunction(() => [...document.images].every((i) => i.complete))
      assert.deepEqual(await it.page.evaluate(() => [...document.images].filter((i) => !i.naturalWidth).map((i) => i.src)), [])
      assert.ok(await it.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px`)
    }
  }
}

let failed = 0
// A few at a time: the picture comparison needs a calm computer.
const queue = Object.entries(checks)
await Promise.all([0, 1, 2].map(async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [name, check] = next
    try { await check(); console.log(`ok   ${name}`) }
    catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message.split('\n').slice(0, 6).join('\n     ')}`) }
  }
}))
for (const trouble of new Set(troubles)) { failed++; console.log(`FAIL ${trouble}`) }
await browser.close()
server.close()
process.exit(failed ? 1 : 0)
