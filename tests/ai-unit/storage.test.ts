import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { readManifest, writeCanvas, writeChat, writeDocument, writeManifest, writeNote } from '../../src/main/services/storage'
import { noteRead, writeOver } from '../../src/main/services/outside-changes'
import { projectsReachable } from '../../src/main/services/reachable'
import { recordSave } from '../../src/main/services/writing-log'
import { createEmptyDocument } from '../../src/shared/project-types'

const doc = { id: 'a', type: 'document', title: 'One', children: [] }
function make(manifest: object = {}): string {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'leditor-storage-')), 'Book.bookproj')
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ schemaVersion: 1, title: 'P', tree: [doc], trash: [], settings: {}, ...manifest }))
  return dir
}

test('nothing is written into a project that was moved away', async () => {
  const dir = make()
  await writeDocument(dir, 'a', createEmptyDocument())
  const manifest = await readManifest(dir)
  fs.renameSync(dir, `${dir}-moved`)
  await assert.rejects(writeDocument(dir, 'a', createEmptyDocument()), /Book\.bookproj/)
  await assert.rejects(writeNote(dir, 'a', 'x'))
  await assert.rejects(writeCanvas(dir, 'a', []))
  await assert.rejects(writeChat(dir, '', []))
  await assert.rejects(writeManifest(dir, manifest))
  await assert.rejects(recordSave(dir, 'a', { words: 0, chars: 0 }, { words: 1, chars: 3 }))
  assert.equal(fs.existsSync(dir), false)
  fs.renameSync(`${dir}-moved`, dir)
  await writeNote(dir, 'a', 'x')
})

test('project.json: what is missing is filled in, what cannot be told is an error', async () => {
  const fixed = await readManifest(make({ title: { a: 1 }, tree: [{ id: 'f', type: 'folder', title: 5 }, { ...doc, synopsis: [] }], settings: null }))
  assert.equal(fixed.title, 'Book')
  assert.deepEqual(fixed.tree[0], { id: 'f', type: 'folder', title: '', children: [] })
  assert.equal('synopsis' in fixed.tree[1], false)
  assert.equal(typeof fixed.settings.fontSize, 'number')
  for (const tree of [[null], [5], [{ ...doc, id: 7 }], [{ ...doc, type: 'poem' }], [{ id: 'f', type: 'folder', title: 'F', children: [null] }]]) {
    await assert.rejects(readManifest(make({ tree })), JSON.stringify(tree))
  }
  for (const trash of [[null], [{}], [{ node: null }]]) await assert.rejects(readManifest(make({ trash })), JSON.stringify(trash))
})

test('a file made by another program where there was none is kept', async () => {
  const file = path.join(make(), 'note.json')
  const kept: string[] = []
  const save = (text: string): Promise<boolean> =>
    writeOver(file, async () => kept.push(fs.readFileSync(file, 'utf8')), async () => fs.writeFileSync(file, text))
  await noteRead(file)
  fs.writeFileSync(file, 'theirs')
  assert.equal(await save('mine'), true)
  assert.deepEqual(kept, ['theirs'])
  assert.equal(await save('mine 2'), false)
})

test('which projects are there', async () => {
  const dir = make()
  const gone = path.join(path.dirname(dir), 'Other.bookproj')
  const away = path.join(path.dirname(dir), 'no such folder', 'Other.bookproj')
  assert.deepEqual(await projectsReachable([dir, gone, away, '\\\\server\\share\\B.bookproj', 5]), ['here', 'gone', 'away', 'unknown', 'gone'])
  assert.deepEqual(await projectsReachable('x'), [])
})
