import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { deleteChat, readChat, writeChat, writeChatContext, readChatContext } from '../../src/main/services/storage'
import { createSnapshot, restoreSnapshot } from '../../src/main/services/backup'

const project = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leditor-chat-'))
  fs.writeFileSync(
    path.join(dir, 'project.json'),
    JSON.stringify({ schemaVersion: 1, title: 'P', createdAt: '', updatedAt: '', tree: [], trash: [], settings: {} })
  )
  return dir
}
const msg = (content: string): { role: string; content: string } => ({ role: 'user', content })

test('every work has its own conversation', async () => {
  const dir = project()
  await writeChat(dir, 'book-a', [msg('a')])
  await writeChat(dir, '', [msg('loose')])
  assert.deepEqual(await readChat(dir, 'book-a'), [msg('a')])
  assert.deepEqual(await readChat(dir, ''), [msg('loose')])
  assert.deepEqual(await readChat(dir, 'book-b'), [])
  await assert.rejects(writeChat(dir, '../x', []))
})

test('the history shared by the project is offered until one work continues it, and is kept on disk', async () => {
  const dir = project()
  fs.writeFileSync(path.join(dir, 'chat.json'), JSON.stringify([msg('old')]))
  assert.deepEqual(await readChat(dir, 'book-a'), [msg('old')])
  assert.deepEqual(await readChat(dir, 'book-b'), [msg('old')])
  await writeChat(dir, 'book-a', [msg('old'), msg('new')])
  assert.deepEqual(await readChat(dir, 'book-b'), [])
  await deleteChat(dir, 'book-a')
  assert.deepEqual(await readChat(dir, 'book-a'), [])
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'chat.json'), 'utf8')), [msg('old')])
})

const places = (dir: string): string[] => [path.join(dir, 'backups')]
/** As copies were before 1.0.50: only what there was, and no list of files. */
function makeOld(dir: string, id: string): void {
  const copy = path.join(dir, 'backups', id)
  const meta = path.join(copy, 'meta.json')
  fs.writeFileSync(meta, JSON.stringify({ ...JSON.parse(fs.readFileSync(meta, 'utf8')), files: undefined }))
  for (const sub of ['notes', 'canvases']) fs.rmSync(path.join(copy, sub), { recursive: true })
}

test('a backup holds the instructions and brings them back; one without them leaves them alone', async () => {
  const dir = project()
  const before = await createSnapshot(dir, 'manual', places(dir))
  makeOld(dir, before!.id)
  const first = { instructions: 'first', works: {} }
  await writeChatContext(dir, first)
  const snap = await createSnapshot(dir, 'manual', places(dir))
  await writeChatContext(dir, { instructions: 'second', works: {} })
  await restoreSnapshot(dir, snap!.id, places(dir))
  assert.deepEqual(await readChatContext(dir), first)
  await restoreSnapshot(dir, before!.id, places(dir))
  assert.deepEqual(await readChatContext(dir), first)
})
