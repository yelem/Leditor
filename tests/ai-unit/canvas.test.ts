import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  type CanvasItem,
  type LinkItem,
  type ShapeItem,
  type StrokeItem,
  richFromText,
  richText,
  sanitizeItems
} from '@shared/canvas-types'
import {
  alignItems,
  copyItems,
  distributeItems,
  eraseStroke,
  hitItem,
  intersects,
  itemBounds,
  labelSize,
  linkShapes,
  labelParts,
  shortLabel,
  moveItem,
  movedWith,
  resizeRect,
  scaleItem,
  snapToBoxes,
  strokeGeometry,
  strokePoints,
  withGroups
} from '@shared/canvas-geometry'
import { arrangeByLinks, mergeLinks, changes, layItems } from '@shared/canvas-layout'
import { hexToHsv, hsvToHex, parseHex } from '../../src/renderer/src/components/Canvas/color'

let n = 0
const newId = (): string => `n${++n}`
const look = { fontFamily: '', fontSize: 16, color: 'ink' as const, align: 'left' as const }
const shape = (id: string, x: number, y: number, w = 100, h = 50, more: Partial<ShapeItem> = {}): ShapeItem => ({
  id, x, y, w, h, ...look, type: 'shape', shape: 'rect', stroke: 'ink', fill: null, size: 2, dash: false, opacity: 1,
  doc: richFromText(''), ...more
})
const stroke = (id: string, points: Array<[number, number, number]>): StrokeItem => ({
  id, ...strokeGeometry(points), type: 'stroke', brush: 'pen', color: 'ink', size: 4, opacity: 1, smooth: 0.5, simulate: true
})
const link = (id: string, from: LinkItem['from'], to: LinkItem['to']): LinkItem => ({
  id, x: 0, y: 0, w: 0, h: 0, type: 'link', from, to, label: '', color: 'gray', size: 2, dash: false, arrows: 'end', curve: 'curve'
})
const none = new Map()

test('stored items: good ones are kept as they are, damaged ones are dropped', () => {
  const good: CanvasItem[] = [shape('a', 0, 0), stroke('s', [[0, 0, 0.5], [10, 5, 1]]), link('l', { item: 'a' }, { x: 5, y: 6 })]
  assert.deepEqual(sanitizeItems(JSON.parse(JSON.stringify(good))), good)
  const bad = [
    null,
    { ...good[0], id: '../x' },
    { ...good[0], id: 'a' }, // the first with this id wins
    { ...good[0], id: 'a' },
    { ...good[1], id: 'p', points: '1,2;evil' },
    { ...good[2], id: 'q', to: { item: 'gone' } },
    { id: 'i', type: 'image', src: 'https://example.com/x.png' },
    { id: 'z', type: 'unknown' }
  ]
  assert.deepEqual(sanitizeItems(bad).map((i) => i.id), ['a'])
  assert.deepEqual(sanitizeItems('nope'), [])
})

test('stored values cannot carry styles, markup or absurd numbers', () => {
  const [item] = sanitizeItems([
    {
      ...shape('a', 0, 0),
      x: Number.NaN,
      w: 1e30,
      stroke: 'url(https://example.com)',
      fill: '#12345g',
      fontFamily: 'x; background: url(http://a)',
      doc: {
        type: 'doc',
        content: [
          { type: 'script', content: [{ type: 'text', text: 'no' }] },
          { type: 'paragraph', attrs: { onclick: 'x' }, content: [{ type: 'text', text: 'ok', marks: [{ type: 'bold', attrs: { a: 1 } }, { type: 'link' }] }] }
        ]
      }
    }
  ]) as ShapeItem[]
  assert.equal(item.x, 0)
  assert.equal(item.w, 1e6)
  assert.equal(item.stroke, 'ink')
  assert.equal(item.fill, 'gray')
  assert.equal(item.fontFamily, '')
  assert.deepEqual(item.doc.content, [{ type: 'paragraph', content: [{ type: 'text', text: 'ok', marks: [{ type: 'bold' }] }] }])
})

test('rich text and plain text turn into each other', () => {
  assert.equal(richText(richFromText('one\n\ntwo')), 'one\n\ntwo')
  assert.equal(richText(richFromText('')), '')
})

test('a stroke keeps its points and pressure through storing and moving', () => {
  const s = stroke('s', [[10, 20, 0.2], [30.5, 25, 0.9], [30.5, 25, 0.9]])
  assert.equal(s.points, '0,0,20;205,50,90')
  assert.deepEqual([s.x, s.y, s.w, s.h], [10, 20, 20.5, 5])
  const moved = moveItem(s, 5, 5) as StrokeItem
  assert.deepEqual(strokePoints(moved), [[0, 0, 0.2], [20.5, 5, 0.9]])
})

test('scaling a stroke scales its line, not its width', () => {
  const s = stroke('s', [[0, 0, 0.5], [10, 10, 0.5]])
  const big = scaleItem(s, { x: 0, y: 0, w: 10, h: 10 }, { x: 0, y: 0, w: 30, h: 20 }) as StrokeItem
  assert.deepEqual([big.w, big.h, big.size], [30, 20, 4])
  // A flat line cannot be stretched across: it must not become NaN.
  const flat = stroke('f', [[0, 0, 0.5], [10, 0, 0.5]])
  const out = scaleItem(flat, { x: 0, y: 0, w: 10, h: 0 }, { x: 0, y: 0, w: 20, h: 8 }) as StrokeItem
  assert.deepEqual([out.w, out.h], [20, 0])
})

test('the eraser cuts a stroke in two, wherever its points are', () => {
  const s = stroke('s', [[0, 0, 0.5], [100, 0, 0.5]])
  const parts = eraseStroke(s, { x: 50, y: -20 }, { x: 50, y: 20 }, 5, newId)
  assert.equal(parts?.length, 2)
  assert.ok(parts && parts[0].x + parts[0].w < 45 && parts[1].x > 55)
  assert.equal(eraseStroke(s, { x: 50, y: 40 }, { x: 60, y: 40 }, 5, newId), null)
  assert.deepEqual(eraseStroke(s, { x: -10, y: 0 }, { x: 110, y: 0 }, 5, newId), [])
})

test('what is under the pointer: outline of an empty shape, inside of a filled one', () => {
  const empty = shape('a', 0, 0, 100, 100)
  assert.equal(hitItem(empty, { x: 50, y: 50 }, 4, none), false)
  assert.equal(hitItem(empty, { x: 1, y: 50 }, 4, none), true)
  assert.equal(hitItem({ ...empty, fill: 'red' }, { x: 50, y: 50 }, 4, none), true)
  assert.equal(hitItem({ ...empty, doc: richFromText('x') }, { x: 50, y: 50 }, 4, none), true)
  const round = { ...empty, shape: 'ellipse' as const, fill: 'red' as const }
  assert.equal(hitItem(round, { x: 5, y: 5 }, 0, none), false)
})

test('arrows follow their items, and several between the same two are apart', () => {
  const items = [shape('a', 0, 0), shape('b', 300, 0), link('l', { item: 'a' }, { item: 'b' }), link('k', { item: 'b' }, { item: 'a' })]
  const shapes = linkShapes(items)
  const l = shapes.get('l')
  assert.ok(l)
  assert.equal(l.start.x, 100)
  assert.equal(l.end.x, 300)
  assert.notEqual(l.middle.y, shapes.get('k')?.middle.y)
  assert.equal(hitItem(items[2], l.middle, 3, shapes), true)
  assert.ok(itemBounds(items[2], shapes).w >= 200)
})

test('groups are selected whole, frames take what is in them', () => {
  const items: CanvasItem[] = [
    { id: 'f', type: 'frame', x: 0, y: 0, w: 200, h: 200, title: '', color: 'gray' },
    shape('in', 10, 10),
    shape('out', 150, 10),
    { ...shape('g1', 500, 0), group: 'g' },
    { ...shape('g2', 700, 0), group: 'g' }
  ]
  assert.deepEqual([...withGroups(items, new Set(['g1']))], ['g1', 'g2'])
  assert.deepEqual([...movedWith(items, new Set(['f']), none)], ['f', 'in'])
})

test('resizing keeps the opposite side, the ratio, and a least size', () => {
  const r = { x: 0, y: 0, w: 100, h: 50 }
  assert.deepEqual(resizeRect(r, 'nw', 20, 10, false), { x: 20, y: 10, w: 80, h: 40 })
  assert.deepEqual(resizeRect(r, 'se', 100, 0, true), { x: 0, y: 0, w: 200, h: 100 })
  assert.deepEqual(resizeRect(r, 'w', 500, 0, false), { x: 92, y: 0, w: 8, h: 50 })
})

test('aligning and spacing', () => {
  const items = [shape('a', 0, 0), shape('b', 130, 40), shape('c', 400, 10)]
  const ids = new Set(['a', 'b', 'c'])
  assert.deepEqual(alignItems(items, ids, 'top', none).map((i) => i.y), [0, 0, 0])
  assert.deepEqual(distributeItems(items, ids, 'x', none).map((i) => i.x), [0, 200, 400])
  const snap = snapToBoxes({ x: 103, y: 300, w: 50, h: 50 }, [{ x: 0, y: 0, w: 100, h: 50 }], 5)
  assert.equal(snap.dx, -3)
  assert.equal(snap.dy, 0)
  assert.equal(snap.guides.length, 1)
})

test('copies are on their own: arrows and groups point to the copies', () => {
  const items: CanvasItem[] = [
    { ...shape('a', 0, 0), group: 'g', locked: true },
    { ...shape('b', 200, 0), group: 'g' },
    link('l', { item: 'a' }, { item: 'b' }),
    link('m', { item: 'a' }, { item: 'elsewhere' })
  ]
  const copies = copyItems(items, 10, 10, newId)
  assert.equal(copies.length, 3)
  const [a, b, l] = copies as [ShapeItem, ShapeItem, LinkItem]
  assert.equal(a.x, 10)
  assert.equal(a.locked, undefined)
  assert.ok(a.group && a.group === b.group && a.group !== 'g')
  assert.deepEqual([l.from, l.to], [{ item: a.id }, { item: b.id }])
})

const card = (id: string, x = 0, y = 0, more: Partial<CanvasItem> = {}): CanvasItem =>
  ({ id, type: 'card', cardId: `k${id}`, x, y, w: 240, h: 140, ...more }) as CanvasItem
const tie = (id: string, from: string, to: string, label = '', more: Partial<LinkItem> = {}): LinkItem => ({
  ...link(id, { item: from }, { item: to }), label, ...more
})
const linksOf = (items: CanvasItem[]): LinkItem[] => items.filter((i): i is LinkItem => i.type === 'link')

test('arranged by arrows: connected cards together, nothing on anything', () => {
  // One in the middle of many, a second circle, a pair apart, one alone.
  const cards = Array.from({ length: 14 }, (_, i) => card(`c${i}`, (i % 4) * 20, i * 5))
  const ties = [1, 2, 3, 4, 5, 6, 7].map((i) => tie(`h${i}`, 'c0', `c${i}`, 'лучший друг'))
  ties.push(tie('a', 'c8', 'c4', 'отец'), tie('b', 'c8', 'c9', 'отец'), tie('c', 'c4', 'c9', 'старшая сестра'), tie('d', 'c10', 'c11', 'враг'))
  const out = arrangeByLinks([...cards, ...ties])
  assert.deepEqual(arrangeByLinks([...cards, ...ties]), out, 'the same each time')
  const at = new Map(out.map((i) => [i.id, i]))
  const placed = out.filter((i) => i.type === 'card')
  for (const a of placed) for (const b of placed) assert.ok(a === b || !intersects(a, b), `${a.id} is on ${b.id}`)
  // No line goes through a card, no label lies on a card or another label.
  const shapes = linkShapes(out)
  const labels = linksOf(out).map((l) => {
    const { w, h } = labelSize(l.label)
    const m = shapes.get(l.id)!.middle
    return { id: l.id, x: m.x - w / 2, y: m.y - h / 2, w, h }
  })
  for (const l of linksOf(out)) {
    const { start, end } = shapes.get(l.id)!
    const ends = ['item' in l.from && l.from.item, 'item' in l.to && l.to.item]
    for (const c of placed) {
      if (ends.includes(c.id)) continue
      for (let t = 0; t <= 1; t += 0.02) {
        const p = { x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t, w: 0, h: 0 }
        assert.ok(!intersects(p, c), `${l.id} goes through ${c.id}`)
      }
    }
  }
  for (const a of labels) {
    for (const c of placed) assert.ok(!intersects(a, c), `the label of ${a.id} is on ${c.id}`)
    for (const b of labels) assert.ok(a === b || !intersects(a, b), `labels ${a.id} and ${b.id}`)
  }
  const far = (a: string, b: string): number => Math.hypot(at.get(a)!.x - at.get(b)!.x, at.get(a)!.y - at.get(b)!.y)
  assert.ok(far('c10', 'c11') < far('c10', 'c0'), 'a pair stands apart from the rest')
})

test('arranging leaves alone what is locked, framed, drawn or not chosen', () => {
  const frame = { id: 'f', type: 'frame', x: 1000, y: 0, w: 400, h: 400, title: '', color: 'gray' } as CanvasItem
  const items = [frame, card('in', 1050, 50), card('locked', 0, 900, { locked: true }), stroke('s', [[0, 0, 1], [50, 50, 1]]), shape('box', 500, 500),
    card('a'), card('b', 5), card('c', 10), tie('l', 'a', 'b'), tie('m', 'in', 'a')]
  const out = arrangeByLinks(items)
  for (const id of ['f', 'in', 'locked', 's', 'box', 'm']) assert.equal(out.find((i) => i.id === id), items.find((i) => i.id === id), id)
  const moved = out.filter((i) => ['a', 'b', 'c'].includes(i.id))
  for (const m of moved) for (const i of out) assert.ok(i === m || i.type === 'link' || !intersects(m, i), `${m.id} is on ${i.id}`)
  const some = arrangeByLinks(items, new Set(['a', 'b']))
  assert.equal(some.find((i) => i.id === 'c'), items.find((i) => i.id === 'c'))
  assert.equal(arrangeByLinks([card('a')])[0].x, 0)
})

test('several arrows between two become one for each direction', () => {
  const items = [card('a'), card('b'), tie('1', 'a', 'b', 'друг'), tie('2', 'a', 'b', 'сосед'), tie('3', 'a', 'b', 'Друг'), tie('4', 'b', 'a', 'враг'), tie('5', 'a', 'b', 'x', { locked: true })]
  const merged = linksOf(mergeLinks(items, new Set(['a', 'b'])))
  assert.deepEqual(merged.map((l) => [l.id, l.label]), [['1', 'друг, сосед'], ['4', 'враг'], ['5', 'x']])
  const both = linksOf(mergeLinks([card('a'), card('b'), tie('1', 'a', 'b', 'друг'), tie('2', 'b', 'a', 'друг')], new Set(['a', 'b'])))
  assert.deepEqual(both.map((l) => [l.id, l.arrows]), [['1', 'both']])
  // Not between those asked about: as it was.
  assert.equal(mergeLinks(items, new Set(['a'])).length, items.length)
})

test('a large canvas is arranged in a moment', () => {
  const cards = Array.from({ length: 150 }, (_, i) => card(`c${i}`))
  const ties = Array.from({ length: 300 }, (_, i) => tie(`l${i}`, `c${(i * 7) % 150}`, `c${(i * i + 3) % 150}`, 'x'))
  const from = Date.now()
  arrangeByLinks([...cards, ...ties])
  assert.ok(Date.now() - from < 6000, `${Date.now() - from} ms`)
  console.log(`150 cards, 300 arrows: ${Date.now() - from} ms`)
})

test('aligning a table of things keeps its rows, and nothing lands on anything', () => {
  const at = (list: CanvasItem[]) => list.filter((i) => i.type !== 'link').map((i) => [i.x, i.y])
  const all = (list: CanvasItem[]) => new Set(list.map((i) => i.id))
  // Rows of three and two, their tops a little uneven.
  const table: CanvasItem[] = [shape('a', 0, 0), shape('b', 200, 5), shape('c', 400, 0), shape('d', 100, 200), shape('e', 300, 200), tie('l', 'a', 'e')]
  assert.deepEqual(at(alignItems(table, all(table), 'left', none)), [[0, 0], [200, 5], [400, 0], [0, 200], [200, 200]])
  assert.deepEqual(at(alignItems(table, all(table), 'right', none)), [[0, 0], [200, 5], [400, 0], [200, 200], [400, 200]])
  assert.deepEqual(at(alignItems(table, all(table), 'centerX', none)), [[0, 0], [200, 5], [400, 0], [100, 200], [300, 200]])
  // One row: on one edge all would lie on each other, so nothing is done.
  const row: CanvasItem[] = [shape('b', 200, 5), shape('a', 0, 0), shape('c', 400, 0)]
  assert.deepEqual(at(alignItems(row, all(row), 'left', none)), [[200, 5], [0, 0], [400, 0]])
  assert.deepEqual(at(alignItems(row, all(row), 'top', none)), [[200, 0], [0, 0], [400, 0]])
  // Nothing in the way: the plain thing.
  const steps: CanvasItem[] = [shape('a', 0, 0), shape('b', 30, 100), shape('c', 70, 200)]
  assert.deepEqual(at(alignItems(steps, all(steps), 'right', none)), [[70, 0], [70, 100], [70, 200]])
  // Every way, on a messy lot.
  const lot = Array.from({ length: 12 }, (_, i) => card(`k${i}`, (i % 4) * 300 + (i * 37) % 50, Math.floor(i / 4) * 200 + (i * 23) % 40))
  for (const to of ['left', 'centerX', 'right', 'top', 'centerY', 'bottom'] as const) {
    const out = alignItems(lot, all(lot), to, none)
    for (const a of out) for (const b of out) assert.ok(a === b || !intersects(a, b), `${to}: ${a.id} is on ${b.id}`)
  }
})

test('equal gaps in a table are those of its columns and rows', () => {
  const xs = [0, 150, 500]
  const table = [0, 90, 400].flatMap((y, r) => xs.map((x, c) => shape(`${r}${c}`, x, y)))
  const ids = new Set(table.map((i) => i.id))
  const across = distributeItems(table, ids, 'x', none)
  assert.deepEqual(across.map((i) => i.x), [0, 250, 500, 0, 250, 500, 0, 250, 500])
  assert.deepEqual(across.map((i) => i.y), table.map((i) => i.y))
  assert.deepEqual(distributeItems(table, ids, 'y', none).map((i) => i.y), [0, 0, 0, 200, 200, 200, 400, 400, 400])
  // Too little room: apart, not onto each other.
  const tight = [shape('a', 0, 0), shape('b', 20, 0), shape('c', 60, 0)]
  assert.deepEqual(distributeItems(tight, new Set(['a', 'b', 'c']), 'x', none).map((i) => i.x), [0, 140, 280])
})

test('a frame is aligned with what is in it', () => {
  const frame = { id: 'f', type: 'frame', x: 300, y: 300, w: 400, h: 300, title: '', color: 'gray' } as CanvasItem
  const items = [shape('a', 0, 0), frame, shape('in', 350, 350), shape('in2', 500, 400)]
  const out = alignItems(items, new Set(['a', 'f', 'in']), 'left', none)
  assert.deepEqual(out.map((i) => i.x), [0, 0, 50, 200])
})

test('labels: said once, and short', () => {
  assert.deepEqual(labelParts('лучший друг, друг, Лучший друг'), ['лучший друг'])
  assert.deepEqual(labelParts('соперница, соперница за Олега, враг'), ['соперница за Олега', 'враг'])
  assert.deepEqual(shortLabel('должен вернуть горн, друг'), { text: 'должен вернуть горн, друг', more: 0 })
  assert.deepEqual(shortLabel('заинтересована в нём, считает инвестицией, стремится заручиться поддержкой, наставница'), { text: 'заинтересована в нём', more: 3 })
  const long = 'x'.repeat(300)
  assert.deepEqual(shortLabel(long), { text: long, more: 0 })
  assert.ok(labelSize(long).h <= 62)
})

test('a grid, a row and a column: labels fit between, and each is something else', () => {
  const list: CanvasItem[] = Array.from({ length: 7 }, (_, i) => card(`k${i}`, (i % 3) * 260, Math.floor(i / 3) * 170))
  const items = [...list, { ...tie('l', 'k0', 'k1'), label: 'должен вернуть горн, друг' } as CanvasItem]
  const ids = new Set(items.map((i) => i.id))
  const places = (as: 'grid' | 'row' | 'column'): CanvasItem[] => layItems(items, ids, as, none).filter((i) => i.type === 'card')
  const row = places('row')
  const column = places('column')
  const grid = places('grid')
  assert.deepEqual([new Set(row.map((i) => i.y)).size, new Set(row.map((i) => i.x)).size], [1, 7])
  assert.deepEqual([new Set(column.map((i) => i.y)).size, new Set(column.map((i) => i.x)).size], [7, 1])
  assert.deepEqual([new Set(grid.map((i) => i.y)).size, new Set(grid.map((i) => i.x)).size], [3, 3])
  const label = labelSize('должен вернуть горн, друг')
  assert.ok(row[1].x - row[0].x - row[0].w >= label.w + 50)
  assert.ok(column[1].y - column[0].y - column[0].h >= label.h + 50)
  const tied = arrangeByLinks(items, ids)
  assert.ok(changes(items, tied) && !changes(tied, arrangeByLinks(tied, ids)), 'by the arrows twice')
  for (const as of ['row', 'column', 'grid'] as const) {
    const once = layItems(items, ids, as, none)
    assert.ok(changes(items, once), as)
    assert.ok(!changes(once, layItems(once, ids, as, none)), `${as} twice`)
    if (as === 'row') assert.ok(!changes(once, distributeItems(once, ids, 'y', none)))
    if (as === 'column') assert.ok(!changes(once, distributeItems(once, ids, 'x', none)))
  }
})

test('an arrow goes around the cards on its way, there and back on two sides', () => {
  const row: CanvasItem[] = [0, 1, 2, 3, 4].map((i) => card(`k${i}`, i * 480, 0))
  const items = [...row, tie('there', 'k0', 'k4'), tie('back', 'k4', 'k0'), tie('next', 'k1', 'k2')]
  for (const curve of ['curve', 'straight'] as const) {
    const shapes = linkShapes(items.map((i) => (i.type === 'link' ? { ...i, curve } : i)))
    const inside = (id: string): number =>
      (shapes.get(id)?.line ?? []).filter((p) => row.slice(1, 4).some((c) => p.x > c.x && p.x < c.x + c.w && p.y > c.y && p.y < c.y + c.h)).length
    assert.equal(inside('there') + inside('back'), 0)
    assert.ok((shapes.get('there')?.middle.y ?? 0) < 0)
    assert.ok((shapes.get('back')?.middle.y ?? 0) > row[0].h)
    assert.equal(shapes.get('next')?.start.y, shapes.get('next')?.end.y)
  }
})

test('colors: codes there and back', () => {
  for (const hex of ['#000000', '#ffffff', '#4697bf', '#d97a1f', '#12ab34', '#ff00ff']) assert.equal(hsvToHex(hexToHsv(hex)), hex)
  assert.deepEqual(['#ABC', 'a1b2c3', ' #fff ', '12', 'red', '#12345'].map(parseHex), ['#aabbcc', '#a1b2c3', '#ffffff', null, null, null])
})
