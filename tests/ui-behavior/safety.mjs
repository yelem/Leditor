// Nothing that is written may get lost: unreadable chapters, a disk that
// refuses, leaving and closing in the middle of it. See README.md.
// Usage: node tests/ui-behavior/safety.mjs [case-regex]   (after npm run build)
import { _electron as electron } from 'playwright-core'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { createRequire } from 'node:module'
import { buildProject } from '../editor-e2e/fixture.mjs'
import { writeLauncher } from '../launch.mjs'

const REPO = path.resolve(import.meta.dirname, '../..')
const ELECTRON = createRequire(path.join(REPO, 'package.json'))('electron')
const ONLY = process.argv[2] ? new RegExp(process.argv[2]) : null
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'leditor-safety-'))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

const shot = (page, name) => page.screenshot({ path: path.join(WORK, `${name}.png`) })

/** A program of its own for every case: some of them end it. */
async function start(name, prepare = () => undefined) {
  const dir = path.join(WORK, name)
  fs.mkdirSync(dir)
  const project = path.join(dir, 'book.bookproj')
  buildProject(project)
  const file = (id) => path.join(project, 'content', `t-${id}.json`)
  prepare({ project, file })
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [writeLauncher(path.join(dir, 'launcher.js'), path.join(dir, 'udata')), project]
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(6000)
  await page.waitForSelector('.tree__label, .start__recover')
  await wait(400)
  const row = (title) => page.locator('.tree__label', { hasText: new RegExp(`^${title}$`) }).first()
  const prose = page.locator('.editor__pane .ProseMirror').first()
  const status = page.locator('.editor__status-save')
  const open = async (title) => {
    await row(title).click()
    await page.waitForFunction(
      (t) => document.querySelector('.editor__doc-title')?.textContent === t && document.querySelector('.editor__scroll').dataset.ready,
      title
    )
  }
  const type = async (text) => {
    await prose.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.type(text)
  }
  /** Answers of the message boxes to come, by button number. */
  const answer = (...buttons) =>
    app.evaluate(({ dialog }, list) => {
      globalThis.asked = 0
      dialog.showMessageBox = async () => {
        globalThis.asked++
        return { response: list.length > 1 ? list.shift() : list[0], checkboxChecked: false }
      }
    }, buttons)
  const closeWindow = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  const text = (id) => fs.readFileSync(file(id), 'utf8')
  return { app, page, project, file, row, prose, status, open, type, answer, closeWindow, text }
}

const results = []
async function run(name, prepare, fn) {
  if (ONLY && !ONLY.test(name)) return
  const fails = []
  const eq = (got, want, what) => got === want || fails.push(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`)
  let it
  try {
    it = await start(name, prepare)
    await fn({ ...it, eq })
  } catch (e) {
    fails.push(`error: ${e.message.split('\n')[0]}`)
    await it?.page.screenshot({ path: path.join(WORK, `fail-${name}.png`) }).catch(() => {})
  }
  await it?.answer(1).catch(() => {})
  await it?.app.close().catch(() => {})
  results.push(fails)
  console.log(`${fails.length ? 'FAIL' : 'ok  '} ${name}`)
  for (const f of fails) console.log(`       ${f}`)
}
const none = () => undefined
const lock = (file) => fs.chmodSync(file, 0o444)
const unlock = (file) => fs.chmodSync(file, 0o666)

/** Answers of main on this channel take longer. */
const slow = (app, channel, ms) =>
  app.evaluate(({ ipcMain }, [name, delay]) => {
    const old = ipcMain._invokeHandlers.get(name)
    if (!old) return
    ipcMain._invokeHandlers.set(name, async (...args) => {
      await new Promise((r) => setTimeout(r, delay))
      return old(...args)
    })
  }, [channel, ms])

const cases = [
  ['damaged-chapter', ({ file }) => fs.writeFileSync(file('multi'), '{"type":"do'), async ({ open, row, page, prose, text, eq }) => {
    await open('Target')
    await row('Multi').click()
    await page.waitForSelector('.editor__problem')
    eq(await prose.isVisible(), false, 'the text of another chapter is shown')
    await page.keyboard.type('X')
    await wait(900)
    eq(text('multi'), '{"type":"do', 'the damaged file')
    await open('Target')
    eq(await prose.isVisible(), true, 'the next chapter is shown')
    eq(await prose.getAttribute('contenteditable'), 'true', 'it can be edited')
  }],
  ['unknown-block', ({ file }) => {
    const doc = JSON.parse(fs.readFileSync(file('multi'), 'utf8'))
    doc.content.push({ type: 'fromTheFuture', content: [] })
    fs.writeFileSync(file('multi'), JSON.stringify(doc))
  }, async ({ row, page, text, eq }) => {
    await row('Multi').click()
    await page.waitForSelector('.editor__problem')
    eq(text('multi').includes('fromTheFuture'), true, 'the file is as it was')
  }],
  ['missing-chapter', ({ file }) => fs.rmSync(file('multi')), async ({ row, page, type, text, file, eq }) => {
    await row('Multi').click()
    await page.waitForSelector('.editor__problem')
    eq(fs.existsSync(file('multi')), false, 'no empty file is made')
    await page.locator('.editor__problem .btn').last().click()
    await page.waitForSelector('.editor__problem', { state: 'detached' })
    await type('Anew')
    await wait(1200)
    eq(text('multi').includes('Anew'), true, 'written anew')
  }],
  ['refused-then-another-chapter', none, async ({ open, type, status, file, text, eq }) => {
    await open('Multi')
    lock(file('multi'))
    await type('FIRST')
    await wait(1200)
    eq(await status.textContent(), 'Save error, retrying…', 'the status')
    await open('Target')
    await type('SECOND')
    await wait(1200)
    eq(text('target').includes('SECOND'), true, 'the second chapter is saved')
    eq(await status.textContent(), 'Save error, retrying…', 'the status in the next chapter')
    unlock(file('multi'))
    await wait(5500)
    eq(text('multi').includes('FIRST'), true, 'the first chapter is saved later')
    eq(await status.textContent(), 'Saved', 'the status at the end')
  }],
  ['changed-outside', none, async ({ open, type, page, file, text, project, eq }) => {
    await open('Multi')
    await type('MINE')
    await wait(1200)
    // As a cloud client would: the chapter comes from another computer.
    const theirs = JSON.parse(text('multi'))
    theirs.content.push({ type: 'paragraph', content: [{ type: 'text', text: 'THEIRS' }] })
    fs.writeFileSync(file('multi'), JSON.stringify(theirs))
    await type('MORE')
    await wait(1500)
    eq(text('multi').includes('MINEMORE') && !text('multi').includes('THEIRS'), true, 'the open text is saved')
    eq(/changed by another program/.test(await page.locator('body').innerText()), true, 'it is told')
    const kept = fs.readdirSync(path.join(project, 'backups')).some((id) => {
      const copy = path.join(project, 'backups', id, 'content', 't-multi.json')
      return fs.existsSync(copy) && fs.readFileSync(copy, 'utf8').includes('THEIRS')
    })
    eq(kept, true, 'the other version is in the backups')
  }],
  ['synopsis-and-card-kept', none, async ({ page, row, project, eq }) => {
    await page.keyboard.press('Control+Shift+KeyK')
    await page.locator('.board__synopsis').first().click()
    await page.keyboard.type('SYNOPSIS')
    await page.keyboard.press('Escape')
    const kept = () => fs.readFileSync(path.join(project, 'project.json'), 'utf8').includes('SYNOPSIS')
    for (let i = 0; i < 30 && !kept(); i++) await wait(100)
    eq(kept(), true, 'the synopsis after Escape')
  }],
  ['refused-on-close', none, async ({ app, open, type, answer, closeWindow, file, text, page, eq }) => {
    await open('Multi')
    lock(file('multi'))
    await type('KEEPME')
    await answer(0)
    await closeWindow()
    await wait(1500)
    eq(await app.evaluate(() => globalThis.asked), 1, 'questions')
    eq(await page.locator('.ProseMirror').first().isVisible(), true, 'the window stays')
    unlock(file('multi'))
    const closed = app.waitForEvent('close', { timeout: 15_000 })
    await closeWindow().catch(() => {})
    await closed
    eq(text('multi').includes('KEEPME'), true, 'written at the second try')
  }],
  ['refused-then-close-anyway', none, async ({ app, open, type, answer, file, eq }) => {
    await open('Multi')
    lock(file('multi'))
    await type('GONE')
    await answer(1)
    const closed = app.waitForEvent('close', { timeout: 15_000 }).then(() => true)
    await app.evaluate(({ app: a }) => a.quit()).catch(() => {})
    eq(await closed, true, 'closed when told to')
    unlock(file('multi'))
  }],
  ['close-while-typing', none, async ({ app, open, type, closeWindow, text }) => {
    await open('Multi')
    await type('LASTWORD')
    const closed = app.waitForEvent('close', { timeout: 15_000 })
    await closeWindow().catch(() => {})
    await closed
    if (!text('multi').includes('LASTWORD')) throw new Error('the last word is lost')
  }],
  ['typing-without-a-pause', none, async ({ open, prose, page, text, eq }) => {
    await open('Multi')
    await prose.click()
    const end = Date.now() + 7000
    while (Date.now() < end) await page.keyboard.type('ab ', { delay: 60 })
    eq(text('multi').includes('ab ab'), true, 'saved in the middle of it')
  }],
  ['undo-after-leaving', none, async ({ open, prose, page, eq }) => {
    await open('Multi')
    const before = await prose.innerText()
    await prose.click()
    await page.keyboard.press('Control+KeyA')
    await page.keyboard.press('Delete')
    await wait(900)
    await open('Target')
    const target = await prose.innerText()
    await prose.click()
    await page.keyboard.press('Control+KeyZ')
    eq(await prose.innerText(), target, 'the other chapter after Ctrl+Z')
    await open('Multi')
    await page.locator('.center-tabs__tab').nth(1).click()
    await page.waitForSelector('.canvas__bar')
    await page.locator('.center-tabs__tab').nth(0).click()
    await open('Multi')
    await prose.click()
    await page.keyboard.press('Control+KeyZ')
    eq(await prose.innerText(), before, 'the chapter after Ctrl+Z')
  }],
  ['enter-on-cancel', none, async ({ row, page, eq }) => {
    const n = await page.locator('.tree__label').count()
    await row('Multi').click({ button: 'right' })
    await page.locator('.ctx__item--danger').click()
    await page.waitForSelector('.modal')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Enter')
    await wait(300)
    eq(await page.locator('.modal').count(), 0, 'the question is closed')
    eq(await page.locator('.tree__label').count(), n, 'chapters')
    // On the button that has the focus at first, Enter still confirms.
    await row('Multi').click({ button: 'right' })
    await page.locator('.ctx__item--danger').click()
    await page.waitForSelector('.modal')
    await page.keyboard.press('Enter')
    await wait(400)
    eq(await page.locator('.tree__label').count(), n - 1, 'chapters after a yes')
  }],
  ['delete-in-a-name', none, async ({ row, page, eq }) => {
    await row('Multi').click()
    await row('Multi').press('F2').catch(() => {})
    if (!(await page.locator('.tree__input').count())) {
      await page.locator('.tree').first().press('F2')
    }
    await page.locator('.tree__input').press('Home')
    await page.keyboard.press('Delete')
    eq(await page.locator('.modal').count(), 0, 'questions')
    eq(await page.locator('.tree__input').inputValue(), 'ulti', 'the name')
  }],
  ['damaged-note', ({ project }) => {
    fs.mkdirSync(path.join(project, 'notes'), { recursive: true })
    fs.writeFileSync(path.join(project, 'notes', 't-multi.json'), '"cut of')
  }, async ({ open, page, project, eq }) => {
    await open('Multi')
    await page.locator('.panel--right .dock__tab').nth(1).click()
    await page.waitForSelector('.notes__problem')
    eq(fs.readFileSync(path.join(project, 'notes', 't-multi.json'), 'utf8'), '"cut of', 'the damaged note')
    await open('Target')
    await page.locator('.notes__prose').click()
    await page.keyboard.type('A note')
    await wait(900)
    eq(fs.readFileSync(path.join(project, 'notes', 't-target.json'), 'utf8').includes('A note'), true, 'the next note is saved')
  }],
  ['earlier-version', undefined, async ({ open, page, prose, row, status, text, type, eq }) => {
    await open('Multi')
    await page.evaluate(() => window.api.backup.snapshot(localStorage.getItem('book-editor.lastProjectPath'), 'manual'))
    await type(' Added later.')
    await page.waitForFunction(() => /Saved/.test(document.querySelector('.editor__status-save')?.textContent ?? ''))
    await open('Target')
    await row('Multi').click({ button: 'right' })
    await page.locator('.ctx__item', { hasText: 'Earlier versions' }).click()
    await page.waitForSelector('.versions__text p')
    await shot(page, 'versions')
    eq(await page.locator('.versions__item').count(), 1, 'versions')
    eq(/Added later/.test(await page.locator('.versions__text').innerText()), false, 'the new text in the old version')
    await page.locator('.backups__snapshot').click()
    await page.waitForSelector('.backups--versions', { state: 'detached' })
    eq(/Added later/.test(await prose.innerText()), false, 'the new text after bringing back')
    await wait(900)
    eq(/Added later/.test(text('multi')), false, 'the new text in the file')
    await prose.click()
    await page.keyboard.press('Control+z')
    eq(/Added later/.test(await prose.innerText()), true, 'the new text after Ctrl+Z')
  }],
  ['damaged-chapter-from-a-copy', undefined, async ({ open, page, file, prose, eq }) => {
    await page.evaluate(() => window.api.backup.snapshot(localStorage.getItem('book-editor.lastProjectPath'), 'manual'))
    fs.writeFileSync(file('multi'), '{"type":"doc","cont')
    await open('Multi').catch(() => undefined)
    await page.locator('.editor__problem .btn', { hasText: 'Earlier versions' }).click()
    await page.waitForSelector('.versions__text p')
    await page.locator('.backups__snapshot').click()
    await page.waitForSelector('.editor__problem', { state: 'detached' })
    eq(/Первый абзац/.test(await prose.innerText()), true, 'the text is back')
    eq(JSON.parse(fs.readFileSync(file('multi'), 'utf8')).type, 'doc', 'the file')
  }],
  ['restore-all', undefined, async ({ open, page, prose, text, type, eq }) => {
    await open('Multi')
    await page.evaluate(() => window.api.backup.snapshot(localStorage.getItem('book-editor.lastProjectPath'), 'manual'))
    await type(' Added later.')
    await page.keyboard.press('Control+p')
    await page.keyboard.type('backups')
    await page.keyboard.press('Enter')
    await page.locator('.backups__item', { hasText: 'manual' }).locator('.backups__btn').first().click()
    await shot(page, 'backups')
    await page.locator('.modal__btn--primary').click()
    await page.waitForSelector('.backups', { state: 'detached' })
    eq(/Added later/.test(text('multi')), false, 'the new text in the file')
    await open('Multi')
    eq(/Первый абзац/.test(await prose.innerText()), true, 'the old text')
    eq(await page.evaluate(async () => (await window.api.backup.list(localStorage.getItem('book-editor.lastProjectPath')))[0].reason), 'pre-restore', 'the newest copy')
  }],
  ['start-screen', ({ project }) => {
    const other = path.join(path.dirname(project), 'Other.bookproj')
    fs.cpSync(project, other, { recursive: true })
    const file = path.join(other, 'project.json')
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), title: 'Other book' }))
  }, async ({ page, project, open, type, text, eq }) => {
    const folder = path.dirname(project)
    const other = path.join(folder, 'Other.bookproj')
    const own = JSON.parse(fs.readFileSync(path.join(project, 'project.json'), 'utf8')).title
    const menu = async (item) => {
      await page.locator('.toolbar__menu-btn').click()
      await page.locator('.toolbar__menu > .toolbar__menu-item', { hasText: item }).click()
    }
    const title = (name) => page.locator('.toolbar__project-name', { hasText: name }).waitFor()
    const names = () => page.locator('.start__title').allTextContents()
    // Unsaved words are written before the project is left.
    await open('Multi')
    await type(' Before leaving.')
    await menu('Close project')
    await page.waitForSelector('.start')
    eq(/Before leaving/.test(text('multi')), true, 'the last words are in the file')
    eq(await page.locator('.dock, .status, .toolbar__menu-btn').count(), 0, 'nothing of the project around it')
    eq((await names()).join(), own, 'the project is in the list')
    eq(await page.locator('.start__when').textContent(), 'today', 'opened today')
    // A second project, and between the two through the menu.
    await page.evaluate((p) => {
      const list = JSON.parse(localStorage.getItem('book-editor.recentProjects'))
      localStorage.setItem('book-editor.recentProjects', JSON.stringify([...list, { path: p, title: 'Other book', openedAt: 1e12 }]))
    }, other)
    await page.reload()
    await page.locator('.start__open').nth(1).click()
    await title('Other book')
    await open('Multi')
    await type(' In the other.')
    await page.locator('.toolbar__menu-btn').click()
    await page.locator('.toolbar__menu-item--more').hover()
    eq((await page.locator('.toolbar__submenu .toolbar__menu-item').allTextContents()).join(), own, 'all but the open one')
    await shot(page, 'recent-menu')
    await page.locator('.toolbar__submenu .toolbar__menu-item').click()
    await title(own)
    // Made in the background; meta.json is written last.
    const closed = () => fs.readdirSync(path.join(other, 'backups')).map((d) => path.join(other, 'backups', d)).find((d) =>
      fs.existsSync(path.join(d, 'meta.json')) && JSON.parse(fs.readFileSync(path.join(d, 'meta.json'), 'utf8')).reason === 'close')
    for (let i = 0; i < 100 && !closed(); i++) await wait(100)
    eq(!!closed() && /In the other/.test(fs.readFileSync(path.join(closed(), 'content', 't-multi.json'), 'utf8')), true, 'the project that was left has its copy')
    await menu('Close project')
    await page.waitForSelector('.start')
    eq((await names()).join(), `${own},Other book`, 'the last one is first')
    // Its folder is away: said so, kept in the list, and opened once it is back.
    fs.renameSync(other, `${other}-away`)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.waitForSelector('.start__item.is-missing')
    eq(await page.locator('.is-missing .start__when').textContent(), 'Folder unavailable', 'the mark')
    await shot(page, 'start')
    await page.locator('.is-missing .start__open').click()
    await page.waitForSelector('.app__error')
    eq((await names()).length, 2, 'still in the list')
    fs.renameSync(`${other}-away`, other)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.waitForSelector('.start__item.is-missing', { state: 'detached' })
    // Off the list, and for good; the files stay.
    await page.locator('.start__item').nth(1).hover()
    await page.locator('.start__forget').nth(1).click()
    eq((await names()).join(), own, 'taken off')
    eq(fs.existsSync(path.join(other, 'project.json')), true, 'its files stay')
    await page.reload()
    await page.waitForSelector('.start__open')
    eq((await names()).join(), own, 'after a restart too')
    await page.locator('.start__open').click()
    await page.waitForSelector('.tree__label')
  }],
  ['folder-moved', none, async ({ open, type, status, page, project, eq }) => {
    await open('Multi')
    await type('BEFORE')
    await wait(1200)
    fs.renameSync(project, `${project}-moved`)
    await type('AFTER')
    await wait(1200)
    eq(await status.textContent(), 'Save error, retrying…', 'the status')
    eq(/no longer here/.test(await page.locator('.app__error').textContent()), true, 'it is told why')
    eq(fs.existsSync(project), false, 'no new folder in the old place')
    fs.renameSync(`${project}-moved`, project)
    await wait(5500)
    eq(fs.readFileSync(path.join(project, 'content', 't-multi.json'), 'utf8').includes('BEFOREAFTER'), true, 'saved once it is back')
    eq(await page.locator('.app__error').count(), 0, 'the message goes')
  }],
  ['late-answer', ({ project }) => {
    const other = path.join(path.dirname(project), 'Other.bookproj')
    fs.cpSync(project, other, { recursive: true })
    const file = path.join(other, 'project.json')
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), title: 'Other book' }))
  }, async ({ app, page, project, eq }) => {
    const other = path.join(path.dirname(project), 'Other.bookproj')
    const read = (p) => JSON.parse(fs.readFileSync(path.join(p, 'project.json'), 'utf8'))
    await slow(app, 'tree:create', 1200)
    // A chapter is being made while the other project is asked for.
    await page.locator('.tree__actions .panel__action').first().click()
    await app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('app:openProject', p), other)
    await page.locator('.toolbar__project-name', { hasText: 'Other book' }).waitFor()
    await wait(1500)
    eq(await page.locator('.toolbar__project-name').textContent(), 'Other book', 'the open project')
    await page.keyboard.press('Control+p')
    await page.keyboard.type('typewriter')
    await page.keyboard.press('Enter')
    await wait(700)
    eq(read(other).title, 'Other book', 'its title in the file')
    eq(read(other).settings.typewriterMode, true, 'the setting')
    eq(read(project).tree.length, read(other).tree.length + 1, 'the chapter is in the first one only')
  }],
  ['setting-keeps-the-tree', none, async ({ page, project, eq }) => {
    const file = path.join(project, 'project.json')
    const now = JSON.parse(fs.readFileSync(file, 'utf8'))
    now.tree.push({ id: 'theirs', type: 'document', title: 'Theirs', children: [] })
    fs.writeFileSync(file, JSON.stringify(now))
    await page.keyboard.press('Control+p')
    await page.keyboard.type('typewriter')
    await page.keyboard.press('Enter')
    await page.locator('.tree__label', { hasText: 'Theirs' }).waitFor()
    eq(fs.readFileSync(file, 'utf8').includes('"theirs"'), true, 'the chapter added by another program')
  }],
  ['typing-during-a-restore', undefined, async ({ app, open, page, text, prose, type, eq }) => {
    await open('Multi')
    await page.evaluate(() => window.api.backup.snapshot(localStorage.getItem('book-editor.lastProjectPath'), 'manual'))
    await type(' Added later.')
    await slow(app, 'backup:restore', 1200)
    await page.keyboard.press('Control+p')
    await page.keyboard.type('backups')
    await page.keyboard.press('Enter')
    await page.locator('.backups__item', { hasText: 'manual' }).locator('.backups__btn').first().click()
    await page.locator('.modal__btn--primary').click()
    await wait(200)
    await page.keyboard.press('Escape')
    await page.mouse.click(5, 300)
    eq(await page.locator('.backups').count(), 1, 'the dialog stays till the end')
    await page.keyboard.type('XYZ')
    await page.waitForSelector('.backups', { state: 'detached' })
    await wait(900)
    eq(/Added later|XYZ/.test(text('multi')), false, 'the new text in the file')
    eq(/Первый абзац/.test(await prose.innerText()) && !/Added later/.test(await prose.innerText()), true, 'the restored chapter is open again')
  }],
  ['refused-then-restore', undefined, async ({ open, page, file, text, type, eq }) => {
    await open('Multi')
    await page.evaluate(() => window.api.backup.snapshot(localStorage.getItem('book-editor.lastProjectPath'), 'manual'))
    lock(file('multi'))
    await type(' Not written.')
    await page.keyboard.press('Control+p')
    await page.keyboard.type('backups')
    await page.keyboard.press('Enter')
    await page.locator('.backups__btn').first().click()
    await page.locator('.modal__btn--primary').click()
    await page.waitForSelector('.backups__error')
    unlock(file('multi'))
    await page.locator('.backups__close').click()
    await wait(5500)
    eq(text('multi').includes('Not written.'), true, 'the text is not thrown away')
  }],
  ['forms-kept-on-close', none, async ({ app, page, project, closeWindow, eq }) => {
    await page.keyboard.press('Control+Shift+KeyK')
    await page.locator('.board__synopsis').first().click()
    await page.keyboard.type('SYNOPSIS')
    const closed = app.waitForEvent('close', { timeout: 15_000 })
    await closeWindow().catch(() => {})
    await closed
    eq(fs.readFileSync(path.join(project, 'project.json'), 'utf8').includes('SYNOPSIS'), true, 'the synopsis')
  }],
  ['new-card-kept-on-close', none, async ({ app, page, project, closeWindow, eq }) => {
    await page.keyboard.press('Control+p')
    await page.keyboard.type('new character')
    await page.keyboard.press('Enter')
    await page.locator('.card-form__name').fill('Halfmade')
    const closed = app.waitForEvent('close', { timeout: 15_000 })
    await closeWindow().catch(() => {})
    await closed
    const file = path.join(project, 'cards.json')
    eq(fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('Halfmade'), true, 'the card')
  }],
  ['damaged-chapter-on-one-page', ({ file }) => fs.writeFileSync(file('multi'), '{"type":"do'), async ({ page, eq }) => {
    await page.keyboard.press('Control+p')
    await page.keyboard.type('one page')
    await page.keyboard.press('Enter')
    await page.waitForSelector('.combined__failed')
    eq(await page.locator('.combined__failed').count(), 1, 'the damaged one is marked')
    eq((await page.locator('.combined__chapter').count()) > 1, true, 'the others are shown')
  }],
  ['close-project-then-quit', none, async ({ app, page, project, eq }) => {
    await page.locator('.tree__label').first().click()
    await page.keyboard.press('F2')
    await page.locator('.tree__input').fill('Renamed')
    await page.keyboard.press('Enter')
    await page.locator('.toolbar__menu-btn').click()
    await page.locator('.toolbar__menu > .toolbar__menu-item', { hasText: 'Close project' }).click()
    const closed = app.waitForEvent('close', { timeout: 15_000 })
    await app.evaluate(({ app: a }) => a.quit()).catch(() => {})
    await closed
    const kept = fs.readdirSync(path.join(project, 'backups')).some((id) => {
      const meta = path.join(project, 'backups', id, 'meta.json')
      return fs.existsSync(meta) && JSON.parse(fs.readFileSync(meta, 'utf8')).reason === 'close'
    })
    eq(kept, true, 'the closing copy')
  }],
  ['malformed-tree', ({ project }) => {
    const file = path.join(project, 'project.json')
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), tree: [null] }))
  }, async ({ page, eq }) => {
    await page.waitForSelector('.app__error')
    eq(await page.locator('.start').count(), 1, 'the start screen, not an empty window')
  }],
  ['damaged-project', ({ project }) => {
    // The copies are in the project folder; project.json is cut short.
    const copy = path.join(project, 'backups', '20260101-120000-000')
    fs.mkdirSync(copy, { recursive: true })
    for (const name of ['project.json', 'content']) fs.cpSync(path.join(project, name), path.join(copy, name), { recursive: true })
    fs.writeFileSync(path.join(copy, 'meta.json'), JSON.stringify({ createdAt: '2026-01-01T12:00:00Z', reason: 'close', documentCount: 3 }))
    fs.truncateSync(path.join(project, 'project.json'), 40)
  }, async ({ app, page, project, open, prose, eq }) => {
    await page.waitForSelector('.app__error')
    await page.locator('.start__recover').click()
    await page.waitForSelector('.recover__item')
    await shot(page, 'recover')
    const target = path.join(path.dirname(project), 'recovered.bookproj')
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, target)
    await page.locator('.recover__item .backups__btn').first().click()
    await page.waitForSelector('.tree__label')
    await open('Multi')
    eq(/Первый абзац/.test(await prose.innerText()), true, 'the text is back')
    eq(fs.statSync(path.join(project, 'project.json')).size, 40, 'the damaged file is left alone')
  }]
]
// Three at a time: every case waits for timers more than it works.
const queue = [...cases]
await Promise.all([1, 2, 3].map(async () => { for (let c; (c = queue.shift()); ) await run(...c) }))
const bad = results.filter((f) => f.length).length
console.log(`\n${results.length - bad}/${results.length} passed. Files: ${WORK}`)
process.exit(bad ? 1 : 0)
