import { test } from 'node:test'
import assert from 'node:assert/strict'
import { type ChapterEdit, dropUnwritten, readChapter, writeChapter } from '../../src/renderer/src/lib/chapter-io'
import { flushAll } from '../../src/renderer/src/lib/flush-registry'

// A disk whose writes finish, or fail, when the test says so.
const disk = new Map<string, unknown>()
let waiting: Array<{ finish: () => void; fail: () => void }> = []
const save = (_path: string, id: string, content: unknown): Promise<void> =>
  new Promise((resolve, reject) =>
    waiting.push({
      finish: () => {
        disk.set(id, content)
        resolve()
      },
      fail: () => reject(new Error('disk'))
    })
  )
const load = async (_path: string, id: string): Promise<unknown> => disk.get(id) ?? null
Object.assign(globalThis, { window: { api: { document: { save, load } } } })

const edit = (text: string): ChapterEdit => ({ path: 'P', docId: 'a', doc: { toJSON: () => text } as never })
const tick = (): Promise<void> => new Promise((r) => setImmediate(r))
const reset = (): void => {
  disk.clear()
  waiting = []
  dropUnwritten()
}

test('a read waits for the write under way', async () => {
  reset()
  disk.set('a', 'old')
  const written = writeChapter(edit('new'))
  let read: unknown = 'none'
  void readChapter('P', 'a').then((v) => (read = v))
  await tick()
  assert.equal(read, 'none')
  waiting[0].finish()
  await written
  await tick()
  assert.equal(read, 'new')
})

test('writes of one chapter keep their order, a skipped one is newer anyway', async () => {
  reset()
  const first = writeChapter(edit('1'))
  const second = writeChapter(edit('2'))
  const third = writeChapter(edit('3'))
  await tick()
  assert.equal(waiting.length, 1)
  waiting[0].finish()
  await first
  await tick()
  assert.equal(waiting.length, 2)
  waiting[1].finish()
  await Promise.all([second, third])
  assert.equal(disk.get('a'), '3')
})

test('text that could not be written is handed over, and its old retry is dropped', async () => {
  reset()
  disk.set('a', 'old')
  const lost = edit('mine')
  const failing = writeChapter(lost)
  waiting[0].fail()
  await assert.rejects(failing)
  assert.equal(await readChapter('P', 'a'), 'mine')
  // Another pane went on from it and saved.
  const next = writeChapter(edit('mine, and more'))
  waiting[1].finish()
  await next
  await writeChapter(lost)
  assert.equal(waiting.length, 2)
  assert.equal(disk.get('a'), 'mine, and more')
})

test('no retry touches the files of a restored backup', async () => {
  reset()
  const lost = edit('mine')
  const failing = writeChapter(lost)
  waiting[0].fail()
  await assert.rejects(failing)
  dropUnwritten()
  disk.set('a', 'restored')
  await writeChapter(lost)
  assert.equal(waiting.length, 1)
  assert.equal(await readChapter('P', 'a'), 'restored')
})

test('a flush waits for writes of panes that are closed already', async () => {
  reset()
  void writeChapter(edit('x'))
  let flushed = false
  void flushAll().then(() => (flushed = true))
  await tick()
  assert.equal(flushed, false)
  waiting[0].finish()
  await tick()
  assert.equal(flushed, true)
})
