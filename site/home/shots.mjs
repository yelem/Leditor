// Takes the pictures of the guide from the demo itself.
// Usage: npm run site:build, node site/demo/tests/serve.mjs 4180, node site/home/shots.mjs
import { mkdtempSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const URL = process.env.DEMO_URL ?? 'http://127.0.0.1:4180/Leditor/demo/index.html?framed&lang=en&theme=light'
const OUT = resolve(import.meta.dirname, 'src/shots')
const raw = mkdtempSync(join(tmpdir(), 'leditor-shots-'))
const browser = await chromium.launch({ channel: 'chrome' })

async function shot(name, size, act, target) {
  const page = await browser.newPage({ viewport: size, deviceScaleFactor: 2, locale: 'en-US' })
  await page.goto(URL)
  await page.locator('.ProseMirror').first().waitFor()
  await page.waitForTimeout(500)
  page.setDefaultTimeout(8000)
  await act(page)
  await page.waitForFunction(() => !document.activeViewTransition)
  await page.mouse.move(size.width / 2, size.height - 6)
  await page.waitForTimeout(500)
  const file = join(raw, `${name}.png`)
  await (target ? page.locator(target).first() : page).screenshot({ path: file })
  await page.close()
  const done = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', file, '-c:v', 'libwebp', '-quality', '86', join(OUT, `${name}.webp`)])
  if (done.status !== 0) throw new Error(`${name}: ${done.stderr}`)
  console.log(name)
}

const canvas = async (page) => {
  await page.getByText('Canvas', { exact: true }).first().click()
  await page.locator('.canvas__area').waitFor()
}

const hide = async (page, ...sides) => {
  for (const side of sides) await page.locator(`.toolbar__icon-toggle >> nth=${side === 'left' ? 0 : -1}`).first().click()
}

const jobs = [
  ['tour', { width: 1240, height: 740 }, async () => {}],
  ['canvas', { width: 1160, height: 640 }, async (page) => {
    await hide(page, 'left', 'right')
    await canvas(page)
    await page.waitForTimeout(700)
    await page.getByRole('button', { name: 'All', exact: true }).first().click()
  }],
  ['board', { width: 1000, height: 620 }, async (page) => {
    await hide(page, 'right')
    await page.keyboard.press('Control+Shift+K')
  }],
  ['cards', { width: 1160, height: 760 }, async (page) => {
    await canvas(page)
    await page.waitForTimeout(700)
    await page.getByRole('button', { name: 'Cards', exact: true }).first().click()
    await page.locator('[role=dialog]').getByText('Tomas Vane', { exact: true }).first().click()
  }, '[role=dialog]'],
  ['export', { width: 1160, height: 760 }, async (page) => {
    await page.getByRole('button', { name: 'Project', exact: true }).click()
    await page.getByText(/^Export/).first().click()
  }, '[role=dialog]'],
  ['side-by-side', { width: 1160, height: 640 }, async (page) => {
    await hide(page, 'right')
    const from = await page.getByText('Low Tide', { exact: true }).first().boundingBox()
    const to = await page.locator('.ProseMirror').first().boundingBox()
    await page.mouse.move(from.x + 10, from.y + 8)
    await page.mouse.down()
    await page.mouse.move(from.x + 40, from.y + 30, { steps: 5 })
    await page.mouse.move(to.x + to.width - 10, to.y + 200, { steps: 12 })
    await page.waitForTimeout(300)
    await page.mouse.up()
  }]
]
const failed = (await Promise.allSettled(jobs.map((job) => shot(...job)))).filter((r) => r.status === 'rejected')
for (const { reason } of failed) console.error(reason.message.split('\n').slice(0, 4).join('\n'))
await browser.close()
process.exit(failed.length ? 1 : 0)
