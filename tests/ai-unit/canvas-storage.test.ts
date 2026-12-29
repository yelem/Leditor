import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  deleteCanvas,
  deleteCardsOf,
  findOnCanvases,
  readCanvas,
  readCards,
  writeCanvas,
  writeCards
} from '../../src/main/services/storage'
import { createSnapshot, restoreSnapshot } from '../../src/main/services/backup'
import { MAX_CANVAS_ITEMS } from '../../src/shared/canvas-types'
import { defaultCards } from '../../src/shared/card-types'

const project = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leditor-canvas-'))
  fs.writeFileSync(
    path.join(dir, 'project.json'),
    JSON.stringify({ schemaVersion: 1, title: 'P', createdAt: '', updatedAt: '', tree: [], trash: [], settings: {} })
  )
  return dir
}
const place = (id: string, cardId: string): object => ({ id, type: 'card', cardId, x: 0, y: 0, w: 10, h: 10 })
const card = (id: string, workId: string | null): object => ({
  id, kind: 'character', name: id, aliases: [], workId, image: null, fields: {}, sources: []
})
const save = (dir: string, ...cards: object[]): Promise<void> => writeCards(dir, { ...defaultCards(), cards })

test('a canvas is stored under its id only, and one without a file is empty', async () => {
  const dir = project()
  assert.deepEqual(await readCanvas(dir, 'a'), [])
  await writeCanvas(dir, 'a', [place('i', 'k')])
  await writeCanvas(dir, 'b', [])
  assert.equal((await readCanvas(dir, 'a')).length, 1)
  assert.deepEqual(await findOnCanvases(dir, ['b', 'a', 'gone'], 'k'), [{ canvasId: 'a', itemId: 'i' }])
  for (const id of ['../x', 'a/b', 'a\\b', '']) await assert.rejects(writeCanvas(dir, id, []), id)
  await assert.rejects(readCanvas(dir, '../project'))
  await deleteCanvas(dir, 'a')
  assert.deepEqual(await readCanvas(dir, 'a'), [])
})

test('damaged, newer and oversized data is refused, not overwritten or cut', async () => {
  const dir = project()
  await writeCanvas(dir, 'a', [place('i', 'k')])
  const file = path.join(dir, 'canvases', 'a.json')
  await assert.rejects(writeCanvas(dir, 'a', null))
  await assert.rejects(writeCanvas(dir, 'a', Array(MAX_CANVAS_ITEMS + 1).fill(place('i', 'k'))))
  assert.equal((await readCanvas(dir, 'a')).length, 1)
  fs.writeFileSync(file, '{"version":1,"items":[')
  await assert.rejects(readCanvas(dir, 'a'))
  fs.writeFileSync(file, '{"version":99,"items":[]}')
  await assert.rejects(readCanvas(dir, 'a'))
  fs.writeFileSync(path.join(dir, 'cards.json'), '{"version":99,"cards":[]}')
  await assert.rejects(readCards(dir))
})

test('cards of a folder deleted for good go with it, the others stay', async () => {
  const dir = project()
  await save(dir, card('a', 'book'), card('b', 'other'), card('c', null))
  await deleteCardsOf(dir, ['book'])
  assert.deepEqual((await readCards(dir)).cards.map((c) => c.id), ['b', 'c'])
})

const places = (dir: string): string[] => [path.join(dir, 'backups')]
/** As copies were before 1.0.50: only what there was, and no list of files. */
function makeOld(dir: string, id: string): void {
  const copy = path.join(dir, 'backups', id)
  const meta = path.join(copy, 'meta.json')
  fs.writeFileSync(meta, JSON.stringify({ ...JSON.parse(fs.readFileSync(meta, 'utf8')), files: undefined }))
  for (const sub of ['notes', 'canvases']) fs.rmSync(path.join(copy, sub), { recursive: true })
}

test('a backup holds canvases and cards; one without them leaves them alone', async () => {
  const dir = project()
  const empty = await createSnapshot(dir, 'manual', places(dir))
  makeOld(dir, empty!.id)
  await writeCanvas(dir, 'a', [place('i', 'k')])
  await save(dir, card('k', null))
  const full = await createSnapshot(dir, 'manual', places(dir))
  await writeCanvas(dir, 'a', [])
  await save(dir)
  await restoreSnapshot(dir, full!.id, places(dir))
  assert.equal((await readCanvas(dir, 'a')).length, 1)
  assert.equal((await readCards(dir)).cards.length, 1)
  await restoreSnapshot(dir, empty!.id, places(dir))
  assert.equal((await readCanvas(dir, 'a')).length, 1)
  assert.equal((await readCards(dir)).cards.length, 1)
})
