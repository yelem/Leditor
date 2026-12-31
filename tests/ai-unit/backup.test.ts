import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  backupPlaces,
  chapterVersion,
  chapterVersions,
  copiesOf,
  createSnapshot,
  deleteSnapshot,
  finishRestore,
  listSnapshots,
  outdatedCopies,
  projectsIn,
  recoverProject,
  restoreSnapshot
} from '../../src/main/services/backup'
import type { BackupInfo } from '../../src/shared/backup-types'

const doc = (text: string): string =>
  JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })

/** A project of two chapters with a picture, and the places of its copies. */
function make(): { project: string; places: string[]; spare: string; write: (id: string, text: string) => void; read: (id: string) => string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'leditor-backup-'))
  const project = path.join(root, 'Book.bookproj')
  for (const dir of ['content', 'images']) fs.mkdirSync(path.join(project, dir), { recursive: true })
  const node = (id: string, title: string): object => ({ id, type: 'document', title, children: [] })
  fs.writeFileSync(
    path.join(project, 'project.json'),
    JSON.stringify({ schemaVersion: 1, title: 'Book', updatedAt: '1', tree: [node('a', 'One'), node('b', 'Two')], trash: [], settings: {} })
  )
  const file = (id: string): string => path.join(project, 'content', `${id}.json`)
  const write = (id: string, text: string): void => {
    fs.rmSync(file(id), { force: true })
    fs.writeFileSync(file(id), text)
  }
  write('a', doc('a1'))
  write('b', doc('b1'))
  fs.writeFileSync(path.join(project, 'images', 'p.png'), 'picture')
  const spare = path.join(root, 'spare')
  return { project, places: backupPlaces(project, '', spare), spare, write, read: (id) => fs.readFileSync(file(id), 'utf8') }
}
const inCopy = (place: string, id: string, file: string): string => path.join(place, id, ...file.split('/'))

test('a copy is made in both places, and only when something changed', async () => {
  const { project, places, write } = make()
  const first = await createSnapshot(project, 'open', places)
  assert.ok(first)
  for (const place of places) {
    assert.equal(fs.readFileSync(inCopy(place, first.id, 'content/a.json'), 'utf8'), doc('a1'))
    assert.equal(fs.readFileSync(inCopy(place, first.id, 'images/p.png'), 'utf8'), 'picture')
  }
  assert.equal(await createSnapshot(project, 'interval', places), null)
  // A new time in project.json is not a change.
  const manifest = path.join(project, 'project.json')
  fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8').replace('"updatedAt":"1"', '"updatedAt":"2"'))
  assert.equal(await createSnapshot(project, 'close', places), null)
  // Asked for: made anyway.
  assert.ok(await createSnapshot(project, 'manual', places))
  write('a', doc('a2'))
  const third = await createSnapshot(project, 'interval', places)
  assert.ok(third)
  assert.equal((await listSnapshots(places)).length, 3)
  // The chapter that stayed the same is one file on the disk, the changed is not.
  const ino = (id: string, file: string): bigint => fs.statSync(inCopy(places[0], id, file), { bigint: true }).ino
  assert.equal(ino(first.id, 'content/b.json'), ino(third.id, 'content/b.json'))
  assert.notEqual(ino(first.id, 'content/a.json'), ino(third.id, 'content/a.json'))
  assert.equal(fs.readFileSync(inCopy(places[0], first.id, 'content/a.json'), 'utf8'), doc('a1'))
})

test('one place out of reach: the other still gets its copy, and the failure is told', async () => {
  const { project, places, spare } = make()
  fs.writeFileSync(spare, 'a file where the folder should be')
  await assert.rejects(createSnapshot(project, 'interval', places))
  assert.equal((await listSnapshots(places)).length, 1)
})

test('which copies are outdated', () => {
  const now = Date.parse('2027-06-15T12:00:00Z')
  const copies: BackupInfo[] = []
  const add = (hoursAgo: number, reason: BackupInfo['reason'] = 'interval'): string => {
    const createdAt = new Date(now - hoursAgo * 3_600_000).toISOString()
    const id = createdAt.replace(/\D/g, '')
    copies.push({ id, createdAt, reason, documentCount: 1 })
    return id
  }
  const lastDay = Array.from({ length: 40 }, (_, i) => add(i * 0.5))
  const twoDays = [add(50), add(50.2), add(50.4)]
  const old = Array.from({ length: 60 * 24 }, (_, i) => add(24 * 40 + i))
  const manual = add(24 * 900, 'manual')
  const ancient = add(24 * 800)
  const restore = add(24 * 20, 'pre-restore')
  const oldRestore = add(24 * 31, 'pre-restore')
  const gone = new Set(outdatedCopies(copies, now))
  assert.ok(lastDay.every((id) => !gone.has(id)))
  assert.deepEqual(twoDays.map((id) => gone.has(id)), [false, true, true])
  const weeks = old.filter((id) => !gone.has(id)).length
  // Days that have copies count: 3 are above, 28 more, then one of each week.
  assert.ok(weeks >= 32 && weeks <= 37, `${weeks} copies of 60 days`)
  assert.deepEqual([manual, ancient, restore, oldRestore].map((id) => gone.has(id)), [false, false, false, false])
  // What is left stays left: another round takes nothing.
  assert.deepEqual(outdatedCopies(copies.filter((c) => !gone.has(c.id)), now), [])
  for (let i = 0; i < 5; i++) add(24 * 10 + i, 'outside')
  assert.ok(outdatedCopies(copies, now).includes(oldRestore), 'over a month old, with five newer')
  // A project not opened for years keeps its last copies.
  const dormant = copies.slice(0, 5).map((c) => ({ ...c, createdAt: '2020-01-01T00:00:00Z' }))
  assert.deepEqual(outdatedCopies(dormant, now), [])
  // The clock jumps two years ahead: the copies are thinned out, not gone.
  const daily = Array.from({ length: 180 }, (_, i) => {
    const createdAt = new Date(now - i * 86_400_000).toISOString()
    return { id: createdAt.replace(/\D/g, ''), createdAt, reason: 'close' as const, documentCount: 1 }
  })
  const left = daily.length - outdatedCopies(daily, now + 730 * 86_400_000).length
  assert.equal(left, daily.length - outdatedCopies(daily, now).length)
  assert.ok(left > 50, `${left} left`)
})

test('restore brings the copy back and keeps what was there before', async () => {
  const { project, places, write, read } = make()
  const first = (await createSnapshot(project, 'open', places))!
  write('a', doc('a2'))
  const { damaged, manifest } = await restoreSnapshot(project, first.id, places)
  assert.deepEqual(damaged, [])
  assert.equal(manifest.title, 'Book')
  assert.equal(read('a'), doc('a1'))
  const [before] = await listSnapshots(places)
  assert.equal(before.reason, 'pre-restore')
  assert.equal(fs.readFileSync(inCopy(places[0], before.id, 'content/a.json'), 'utf8'), doc('a2'))
  assert.ok(!fs.readdirSync(project).some((name) => name.startsWith('.restore')))
  // The copy does not share a file with the project: editing one leaves the other.
  fs.writeFileSync(path.join(project, 'content', 'a.json'), 'changed in place')
  assert.equal(fs.readFileSync(inCopy(places[0], first.id, 'content/a.json'), 'utf8'), doc('a1'))
})

test('a chapter damaged in the copy: the other place has it, or the present text stays', async () => {
  const { project, places, write, read } = make()
  const first = (await createSnapshot(project, 'open', places))!
  write('a', doc('a2'))
  const spoil = (place: string): void => fs.writeFileSync(inCopy(place, first.id, 'content/a.json'), doc('x'))
  spoil(places[0])
  assert.deepEqual((await restoreSnapshot(project, first.id, places)).damaged, [])
  assert.equal(read('a'), doc('a1'))
  write('a', doc('a3'))
  spoil(places[1])
  assert.deepEqual((await restoreSnapshot(project, first.id, places)).damaged, ['One'])
  assert.equal(read('a'), doc('a3'))
  assert.equal(read('b'), doc('b1'))
})

test('notes and cards are checked too, and project.json is taken from the place that has it whole', async () => {
  const { project, places } = make()
  const note = path.join(project, 'notes', 'a.json')
  const cards = path.join(project, 'cards.json')
  const put = (file: string, text: string): void => {
    fs.rmSync(file, { force: true })
    fs.writeFileSync(file, text)
  }
  fs.mkdirSync(path.dirname(note))
  put(note, '"note 1"')
  put(cards, '{"cards":[1]}')
  const first = (await createSnapshot(project, 'open', places))!
  put(note, '"note 2"')
  put(cards, '{"cards":[2]}')
  for (const file of ['project.json', 'notes/a.json']) fs.writeFileSync(inCopy(places[0], first.id, file), 'null')
  assert.deepEqual((await restoreSnapshot(project, first.id, places)).damaged, [])
  assert.equal(fs.readFileSync(note, 'utf8'), '"note 1"')
  put(note, '"note 2"')
  put(cards, '{"cards":[2]}')
  for (const place of places) for (const file of ['cards.json', 'notes/a.json']) put(inCopy(place, first.id, file), '{"cut')
  assert.deepEqual((await restoreSnapshot(project, first.id, places)).damaged.sort(), ['Cards', 'One'])
  assert.equal(fs.readFileSync(note, 'utf8'), '"note 2"')
  assert.equal(fs.readFileSync(cards, 'utf8'), '{"cards":[2]}')
})

test('a copy that failed halfway leaves nothing', async () => {
  const { project, places } = make()
  fs.rmSync(path.join(project, 'images', 'p.png'))
  // A folder where a picture should be cannot be linked or copied.
  fs.mkdirSync(path.join(project, 'images', 'p.png'))
  await assert.rejects(createSnapshot(project, 'interval', places))
  assert.deepEqual(fs.readdirSync(places[0]).filter((name) => /^\d/.test(name)), [])
})

test('a copy with a damaged project.json changes nothing', async () => {
  const { project, places, write, read } = make()
  const first = (await createSnapshot(project, 'open', places))!
  write('a', doc('a2'))
  for (const place of places) fs.writeFileSync(inCopy(place, first.id, 'project.json'), '{"schema')
  await assert.rejects(restoreSnapshot(project, first.id, places))
  assert.equal(read('a'), doc('a2'))
  assert.ok(!fs.readdirSync(project).some((name) => name.startsWith('.restore')))
})

test('a restore cut off halfway is undone when the project is opened', async () => {
  const { project, read } = make()
  const stage = path.join(project, '.restore-00000000-0000-4000-8000-000000000000')
  fs.mkdirSync(path.join(stage, 'old'), { recursive: true })
  fs.mkdirSync(path.join(stage, 'new'))
  fs.renameSync(path.join(project, 'content'), path.join(stage, 'old', 'content'))
  fs.mkdirSync(path.join(project, 'content'))
  fs.writeFileSync(path.join(project, 'content', 'a.json'), doc('half'))
  await finishRestore(project)
  assert.equal(read('a'), doc('a1'))
  assert.ok(!fs.existsSync(stage))
})

test('versions of one chapter: each text once, not the present one', async () => {
  const { project, places, write } = make()
  await createSnapshot(project, 'open', places)
  write('b', doc('b2'))
  await createSnapshot(project, 'interval', places)
  write('a', doc('a two'))
  await createSnapshot(project, 'interval', places)
  write('a', doc('a three words'))
  const versions = await chapterVersions(project, places, 'a')
  assert.deepEqual(versions.map((v) => v.words), [2, 1])
  assert.equal(JSON.stringify(await chapterVersion(places, versions[1].id, 'a')), doc('a1'))
  await assert.rejects(chapterVersion(places, '../../x', 'a'))
  await assert.rejects(chapterVersion(places, versions[1].id, '../b'))
  await deleteSnapshot(places, versions[0].id)
  assert.equal((await chapterVersions(project, places, 'a')).length, 1)
})

test('a deleted project comes back into a new folder', async () => {
  const { project, places, spare } = make()
  fs.writeFileSync(path.join(project, 'stats.json'), '{"days":{}}')
  const first = (await createSnapshot(project, 'open', places))!
  const [found] = await projectsIn(spare)
  assert.equal(found.title, 'Book')
  assert.equal(found.projectPath, project)
  const target = path.join(path.dirname(project), 'New.bookproj')
  await recoverProject(found, first.id, target)
  assert.equal(fs.readFileSync(path.join(target, 'content', 'a.json'), 'utf8'), doc('a1'))
  assert.ok(fs.existsSync(path.join(target, 'stats.json')))
  await assert.rejects(recoverProject(found, first.id, target), 'never over something')
  fs.rmSync(project, { recursive: true })
  const second = path.join(path.dirname(project), 'Second.bookproj')
  await recoverProject(found, first.id, second)
  assert.equal(fs.readFileSync(path.join(second, 'images', 'p.png'), 'utf8'), 'picture')
  assert.equal(await copiesOf(places[0]), null)
})
