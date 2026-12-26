import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { TreeNode } from '../../src/shared/project-types'
import {
  DEFAULT_WORK_CONTEXT,
  MAX_INSTRUCTIONS_CHARS,
  pickState,
  pickedDocumentIds,
  sanitizeChatContext,
  setPicked
} from '../../src/shared/context-selection'

const doc = (id: string): TreeNode => ({ id, type: 'document', title: id, children: [] })
const folder = (id: string, ...children: TreeNode[]): TreeNode => ({ id, type: 'folder', title: id, children })
const tree = [doc('a'), folder('book', doc('b1'), folder('part', doc('p1'), doc('p2')), doc('b2')), folder('junk', doc('j'))]
const docs = (ids: string[], t = tree): string[] => pickedDocumentIds(t, new Set(ids))

test('nothing is picked by default', () => {
  assert.deepEqual(sanitizeChatContext(null), { instructions: '', works: {} })
})

test('a picked folder covers everything inside, also chapters added later', () => {
  const ids = setPicked(tree, [], 'book', true)
  assert.deepEqual(ids, ['book'])
  assert.deepEqual(docs(ids), ['b1', 'p1', 'p2', 'b2'])
  assert.deepEqual(docs(ids, [folder('book', doc('b1'), doc('new'))]), ['b1', 'new'])
})

test('unpicking a nested chapter keeps the rest of the picked folder', () => {
  const ids = setPicked(tree, ['a', 'book'], 'p1', false)
  assert.deepEqual(docs(ids), ['a', 'b1', 'p2', 'b2'])
  assert.equal(pickState(tree[1], new Set(ids), false), 'partial')
})

test('picking a folder absorbs its chapters; unpicking clears them', () => {
  assert.deepEqual(setPicked(tree, ['p1', 'j'], 'book', true).sort(), ['book', 'j'])
  assert.deepEqual(setPicked(tree, ['b1', 'part', 'b2', 'j'], 'book', false), ['j'])
})

test('all chapters picked one by one show the folder as picked', () => {
  assert.equal(pickState(tree[1], new Set(['b1', 'part', 'b2']), false), 'on')
  assert.equal(pickState(tree[2], new Set(['b1']), false), 'off')
  assert.equal(pickState(folder('empty'), new Set(), false), 'off')
})

test('picks of trashed nodes are kept but not sent', () => {
  const ids = setPicked(tree, ['trashed'], 'a', true)
  assert.deepEqual(ids, ['trashed', 'a'])
  assert.deepEqual(docs(ids), ['a'])
})

test('stored data is sanitized', () => {
  const out = sanitizeChatContext({
    instructions: 'x'.repeat(MAX_INSTRUCTIONS_CHARS + 5),
    works: { w: { mode: 'x', nodeIds: ['a', 1, 'a'], instructions: 7 }, '': { mode: 'summary', nodeIds: 'a', instructions: 'i', cards: true }, bad: null }
  })
  assert.equal(out.instructions.length, MAX_INSTRUCTIONS_CHARS)
  assert.deepEqual(out.works, {
    w: { mode: 'full', nodeIds: ['a'], instructions: '', cards: true },
    '': { mode: 'summary', nodeIds: [], instructions: 'i', cards: true },
    bad: DEFAULT_WORK_CONTEXT
  })
})
