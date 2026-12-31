import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_RECENT, parseRecent, splitPath, withOlder, withOpened, without } from '../../src/renderer/src/lib/recent-projects'

const project = (path: string, openedAt = 1): { path: string; title: string; openedAt: number } => ({ path, title: path, openedAt })

test('recent projects: the opened one goes first, once, and the list has an end', () => {
  const list = [project('C:\\A.bookproj'), project('C:\\B.bookproj')]
  assert.deepEqual(withOpened(list, project('c:\\b.bookproj', 5)).map((p) => p.path), ['c:\\b.bookproj', 'C:\\A.bookproj'])
  // Elsewhere two names that differ in case are two folders.
  assert.equal(withOpened([project('/a.bookproj')], project('/A.bookproj')).length, 2)
  const many = Array.from({ length: 30 }, (_, i) => project(`/${i}`))
  assert.equal(withOpened(many, project('/new')).length, MAX_RECENT)
  assert.deepEqual(without(list, 'C:\\A.bookproj'), [list[1]])
  assert.deepEqual(withOlder([list[0]], list), list)
})

test('recent projects: a damaged list loses only what is damaged', () => {
  assert.deepEqual(parseRecent(null), [])
  assert.deepEqual(parseRecent([null, 1, { path: '' }, { path: '/a', title: 'A' }, project('/b')]), [project('/b')])
})

test('recent projects: the name and the folder of a path', () => {
  assert.deepEqual(splitPath('E:\\Books\\My novel.bookproj'), { name: 'My novel', folder: 'E:\\Books' })
  assert.deepEqual(splitPath('E:\\My novel.bookproj'), { name: 'My novel', folder: 'E:\\' })
  assert.deepEqual(splitPath('/home/me/Novel.bookproj/'), { name: 'Novel', folder: '/home/me' })
  assert.deepEqual(splitPath('/Novel.bookproj'), { name: 'Novel', folder: '/' })
})
