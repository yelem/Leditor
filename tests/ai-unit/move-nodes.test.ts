import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { TreeNode } from '../../src/shared/project-types'
import { moveNodes } from '../../src/main/domain/project-model'

const doc = (id: string): TreeNode => ({ id, type: 'document', title: id, children: [] })
const dir = (id: string, ...children: TreeNode[]): TreeNode => ({ id, type: 'folder', title: id, children })
const show = (tree: TreeNode[]): string =>
  tree.map((n) => (n.type === 'folder' ? `${n.id}(${show(n.children)})` : n.id)).join(' ')

const tree = [dir('A', doc('a1'), doc('a2'), doc('a3')), dir('B', doc('b1'), dir('C', doc('c1'))), doc('x')]

test('one node moves as before', () => {
  assert.equal(show(moveNodes(tree, ['a1'], 'A', 2)), 'A(a2 a1 a3) B(b1 C(c1)) x')
  assert.equal(show(moveNodes(tree, ['a3'], 'A', 0)), 'A(a3 a1 a2) B(b1 C(c1)) x')
  assert.equal(show(moveNodes(tree, ['x'], null, 0)), 'x A(a1 a2 a3) B(b1 C(c1))')
})

test('several keep the order of the tree, whatever order they were picked in', () => {
  assert.equal(show(moveNodes(tree, ['x', 'a3', 'a1'], 'B', 1)), 'A(a2) B(b1 a1 a3 x C(c1))')
})

test('several gather beside one of them', () => {
  assert.equal(show(moveNodes(tree, ['a1', 'a3'], 'A', 3)), 'A(a2 a1 a3) B(b1 C(c1)) x')
  assert.equal(show(moveNodes(tree, ['a1', 'a3'], 'A', 0)), 'A(a1 a3 a2) B(b1 C(c1)) x')
})

test('what is in a moved folder stays in it', () => {
  assert.equal(show(moveNodes(tree, ['C', 'c1', 'a2'], null, 3)), 'A(a1 a3) B(b1) x a2 C(c1)')
})

test('not into itself, nor into what is not there: nothing is lost', () => {
  assert.throws(() => moveNodes(tree, ['x', 'B'], 'C', 0))
  assert.throws(() => moveNodes(tree, ['B'], 'B', 0))
  assert.throws(() => moveNodes(tree, ['x'], 'gone', 0))
  assert.throws(() => moveNodes(tree, ['a1'], 'x', 0))
  assert.equal(moveNodes(tree, ['gone'], null, 0), tree)
  assert.equal(show(moveNodes(tree, ['a1'], 'A', NaN)), 'A(a2 a3 a1) B(b1 C(c1)) x')
})
