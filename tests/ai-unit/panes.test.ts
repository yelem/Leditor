import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  closePane,
  dropMissing,
  openBeside,
  openInPanes,
  parsePanes,
  singlePane,
  type PaneLayout
} from '../../src/renderer/src/store/panes'

const show = (l: PaneLayout): string =>
  l.panes.map((p) => (p.id === l.activeId ? `[${p.docId}]` : String(p.docId))).join(' ')
const any = (): boolean => true

test('a chapter opens in the active pane, or its own is shown', () => {
  const two = openBeside(singlePane('a'), 'b', 'p1', 'after')
  assert.equal(show(two), 'a [b]')
  assert.equal(show(openInPanes(two, 'c')), 'a [c]')
  assert.equal(show(openInPanes(two, 'a')), '[a] b')
})

test('a dropped chapter opens before or after a pane, the fourth takes a pane', () => {
  let l = openBeside(singlePane('a'), 'b', 'p1', 'before')
  assert.equal(show(l), '[b] a')
  l = openBeside(l, 'c', 'p1', 'before')
  assert.equal(show(l), 'b [c] a')
  l = openBeside(l, 'd', 'p1', 'after')
  assert.equal(show(l), 'b c [d]')
  assert.equal(new Set(l.panes.map((p) => p.id)).size, 3)
})

test('a chapter is never open twice: dropped again, its pane moves', () => {
  let l = openBeside(singlePane('a'), 'b', 'p1', 'after')
  const idOfA = l.panes[0].id
  l = openBeside(l, 'a', l.panes[1].id, 'after')
  assert.equal(show(l), 'b [a]')
  assert.equal(l.panes[1].id, idOfA)
  assert.equal(show(openBeside(singlePane('a'), 'a', 'p1', 'after')), '[a]')
})

test('the first chapter takes the empty pane', () => {
  assert.equal(show(openBeside(singlePane(null), 'a', 'p1', 'after')), '[a]')
})

test('closing goes to the neighbour, the last pane stays', () => {
  let l = openBeside(singlePane('a'), 'b', 'p1', 'after')
  l = openBeside(l, 'c', l.activeId, 'after')
  assert.equal(show(closePane(l, l.activeId)), 'a [b]')
  assert.equal(show(closePane(l, l.panes[0].id)), 'b [c]')
  assert.equal(show(closePane(singlePane('a'), 'p1')), '[a]')
})

test('chapters that left the tree close their panes', () => {
  const l = openBeside(singlePane('a'), 'b', 'p1', 'after')
  assert.equal(show(dropMissing(l, (id) => id === 'a')), '[a]')
  assert.equal(show(dropMissing(l, () => false)), '[null]')
  assert.equal(dropMissing(l, any), l)
})

test('stored panes: broken ones are left out, the chapter opened last wins', () => {
  const l = openBeside(singlePane('a'), 'b', 'p1', 'after')
  const raw = JSON.parse(JSON.stringify(l)) as unknown
  assert.deepEqual(parsePanes(raw, 'b', any), l)
  assert.equal(show(parsePanes(raw, 'c', any)), 'a [c]')
  assert.equal(show(parsePanes(raw, 'b', (id) => id === 'b')), '[b]')
  assert.equal(show(parsePanes(null, 'a', any)), '[a]')
  assert.equal(show(parsePanes({ panes: 5 }, null, any)), '[null]')
  assert.equal(show(parsePanes({ panes: [{ id: 'p1', docId: 'a' }, { id: 'p2', docId: 'a' }] }, null, any)), '[a]')
})
