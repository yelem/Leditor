import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  type DockLayout,
  activate,
  defaultDock,
  movePanel,
  parseDock,
  parsePanelZoom,
  resizeGroups,
  stepPanelZoom,
  withAssistant
} from '../../src/renderer/src/store/dock-layout'

/** "project* search / chat*": groups by "/", the shown tab starred. */
const show = (dock: DockLayout): { left: string; right: string } => {
  const side = (groups: DockLayout['left']): string =>
    groups.map((g) => g.tabs.map((id) => (id === g.active ? `${id}*` : id)).join(' ')).join(' / ')
  return { left: side(dock.left), right: side(dock.right) }
}

test('tabs move between the sides and within a strip as before', () => {
  let dock = defaultDock()
  assert.deepEqual(show(dock), { left: 'project* search', right: 'chat* notes' })
  dock = movePanel(dock, 'chat', { side: 'left', groupId: dock.left[0].id })
  assert.deepEqual(show(dock), { left: 'project search chat*', right: 'notes*' })
  dock = movePanel(dock, 'project', { side: 'left', groupId: dock.left[0].id, index: 2 })
  assert.deepEqual(show(dock), { left: 'search project* chat', right: 'notes*' })
  // The last tab leaves: the side is empty, and can be filled again.
  dock = movePanel(dock, 'notes', { side: 'left', groupId: dock.left[0].id })
  assert.deepEqual(show(dock).right, '')
  assert.deepEqual(show(movePanel(dock, 'chat', { side: 'right' })), { left: 'search project notes*', right: 'chat*' })
})

test('a panel goes below or above another one, and back into its tabs', () => {
  let dock = defaultDock()
  dock = movePanel(dock, 'chat', { side: 'left', groupId: dock.left[0].id, split: 'below' })
  assert.deepEqual(show(dock), { left: 'project* search / chat*', right: 'notes*' })
  assert.deepEqual(dock.left.map((g) => g.size), [0.5, 0.5])
  dock = movePanel(dock, 'notes', { side: 'left', groupId: dock.left[1].id })
  assert.deepEqual(show(dock), { left: 'project* search / chat notes*', right: '' })
  dock = movePanel(dock, 'search', { side: 'left', groupId: dock.left[0].id, split: 'above' })
  assert.deepEqual(show(dock).left, 'search* / project* / chat notes*')
  dock = movePanel(dock, 'search', { side: 'left', groupId: dock.left[1].id })
  assert.deepEqual(show(dock).left, 'project search* / chat notes*')
})

test('a group of one panel cannot be split by itself, and keeps it when dropped on itself', () => {
  const dock = movePanel(defaultDock(), 'notes', { side: 'left' })
  const chat = dock.right[0]
  assert.equal(movePanel(dock, 'chat', { side: 'right', groupId: chat.id, split: 'below' }), dock)
  assert.deepEqual(show(movePanel(dock, 'chat', { side: 'right', groupId: chat.id })).right, 'chat*')
})

test('stored layouts: groups, the single list of 1.0.39, and broken ones', () => {
  const dock = movePanel(defaultDock(), 'chat', { side: 'left', split: 'below', groupId: '' })
  assert.ok(dock)
  const stacked = defaultDock()
  const moved = resizeGroups(
    movePanel(stacked, 'chat', { side: 'left', groupId: stacked.left[0].id, split: 'below' }),
    'left',
    stacked.left[0].id,
    0.7
  )
  const back = parseDock(JSON.parse(JSON.stringify(moved)))
  assert.deepEqual(back && show(back), show(moved))
  assert.deepEqual(back?.left.map((g) => g.size), moved.left.map((g) => g.size))
  const old = parseDock({ left: ['project', 'chat'], right: ['search', 'notes'], active: { left: 'chat', right: 'gone' } })
  assert.deepEqual(old && show(old), { left: 'project chat*', right: 'search* notes' })
  // The panel of cards was tried out before 1.0.40, alone or among others.
  const tried = parseDock({
    left: [{ tabs: ['project', 'cards', 'search'], active: 'cards', size: 1 }, { tabs: ['cards'], active: 'cards', size: 1 }],
    right: [{ tabs: ['chat', 'notes'], active: 'notes', size: 1 }]
  })
  assert.deepEqual(tried && show(tried), { left: 'project* search', right: 'chat notes*' })
  for (const bad of [null, {}, { left: ['project'], right: [] }, { left: [{ tabs: [] }], right: [] }, { left: ['project', 'search', 'chat', 'notes'], right: ['chat'] }]) {
    assert.equal(parseDock(bad), null)
  }
})

test('activate shows a panel in its own group only', () => {
  const start = defaultDock()
  const dock = movePanel(start, 'chat', { side: 'left', groupId: start.left[0].id, split: 'below' })
  assert.deepEqual(show(activate(dock, 'search')).left, 'project search* / chat*')
})

test('without the assistant its panel is gone, and comes back to the right', () => {
  const off = withAssistant(defaultDock(), false)
  assert.deepEqual(show(off), { left: 'project* search', right: 'notes*' })
  assert.equal(withAssistant(off, false), off)
  assert.deepEqual(show(parseDock(JSON.parse(JSON.stringify(off)))!), show(off))
  assert.deepEqual(show(withAssistant(off, true)), { left: 'project* search', right: 'chat* notes' })
  // The only panel of its side: the side goes with it.
  let alone = movePanel(defaultDock(), 'notes', { side: 'left' })
  alone = withAssistant(alone, false)
  assert.equal(show(alone).right, '')
  assert.equal(show(withAssistant(alone, true)).right, 'chat*')
})

test('the size of a panel changes by steps, within limits, and 100% is not kept', () => {
  let zoom = stepPanelZoom({}, 'chat', 1)
  assert.deepEqual(zoom, { chat: 1.1 })
  zoom = stepPanelZoom(zoom, 'project', -2)
  assert.deepEqual(zoom, { chat: 1.1, project: 0.8 })
  assert.deepEqual(stepPanelZoom(zoom, 'chat', -1), { project: 0.8 })
  assert.deepEqual(stepPanelZoom(zoom, 'project', null), { chat: 1.1 })
  assert.equal(stepPanelZoom({ chat: 2 }, 'chat', 1).chat, 2)
  assert.deepEqual(parsePanelZoom({ chat: 1.3, notes: 9, search: 'x', other: 1.2 }), { chat: 1.3 })
  assert.deepEqual(parsePanelZoom(null), {})
})
