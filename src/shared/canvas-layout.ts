/**
 * Arranging a canvas by its arrows: what is connected stands together, the
 * most connected in the middle, and lines keep clear of the cards between.
 */

import type { CanvasItem, LinkItem } from './canvas-types'
import {
  type LinkShapes,
  type Point,
  type Rect,
  type Unit,
  contains,
  inflate,
  intersects,
  itemBounds,
  labelParts,
  labelSize,
  lanes,
  linkShapes,
  shiftUnits,
  union,
  units
} from './canvas-geometry'

/** Room between cards: a label of an arrow fits into it. */
const GAP_X = 280
const GAP_Y = 180
/** Between cards without arrows, and between groups. */
const LOOSE_GAP = 60
const GROUP_GAP = 360

const endOf = (link: LinkItem, side: 'from' | 'to'): string | null => {
  const end = link[side]
  return 'item' in end ? end.item : null
}

const MAX_LABEL = 160

/** Labels of several arrows as one, each said once. */
export const joinLabels = (labels: string[]): string => labelParts(labels.filter((l) => l.trim()).join(', ')).join(', ')

/**
 * One arrow for each direction between two of the items, and one with two
 * heads when both directions say the same.
 */
export function mergeLinks(items: CanvasItem[], ids: ReadonlySet<string>): CanvasItem[] {
  const kept = new Map<string, LinkItem>()
  const gone = new Set<string>()
  for (const i of items) {
    if (i.type !== 'link' || i.locked || i.group) continue
    const from = endOf(i, 'from')
    const to = endOf(i, 'to')
    if (!from || !to || from === to || !ids.has(from) || !ids.has(to)) continue
    const same = kept.get(`${from} ${to}`)
    const back = kept.get(`${to} ${from}`)
    if (same && same.arrows === i.arrows) {
      const label = joinLabels([same.label, i.label])
      if (label.length <= MAX_LABEL) {
        kept.set(`${from} ${to}`, { ...same, label })
        gone.add(i.id)
      }
    } else if (!same && back && back.label.trim().toLowerCase() === i.label.trim().toLowerCase()) {
      kept.set(`${to} ${from}`, { ...back, arrows: back.arrows === 'none' && i.arrows === 'none' ? 'none' : 'both' })
      gone.add(i.id)
    } else if (!same) {
      const label = joinLabels([i.label])
      kept.set(`${from} ${to}`, label === i.label ? i : { ...i, label })
    }
  }
  const byId = new Map([...kept.values()].map((l) => [l.id, l]))
  return items.filter((i) => !gone.has(i.id)).map((i) => byId.get(i.id) ?? i)
}

/** The same numbers each time: the same canvas is arranged the same way. */
function random(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const side = (a: Point, b: Point, c: Point): number => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
const crosses = (a: Point, b: Point, c: Point, d: Point): boolean =>
  side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0

/** Whether a line goes through a box around a point. */
function through(a: Point, b: Point, c: Point, hw: number, hh: number): boolean {
  let t0 = 0
  let t1 = 1
  for (const [p, d, lo, hi] of [
    [a.x, b.x - a.x, c.x - hw, c.x + hw],
    [a.y, b.y - a.y, c.y - hh, c.y + hh]
  ]) {
    if (d === 0) {
      if (p < lo || p > hi) return false
      continue
    }
    const u = (lo - p) / d
    const v = (hi - p) / d
    t0 = Math.max(t0, Math.min(u, v))
    t1 = Math.min(t1, Math.max(u, v))
    if (t0 > t1) return false
  }
  return true
}

type Edge = [number, number]
interface Cell {
  w: number
  h: number
}

/** Places of connected things on a grid of cells, by a short annealing. */
function placeGroup(n: number, edges: Edge[], cell: Cell): Point[] {
  const px = cell.w + GAP_X
  const py = cell.h + GAP_Y
  const near: number[][] = Array.from({ length: n }, () => [])
  const own: number[][] = Array.from({ length: n }, () => [])
  edges.forEach(([a, b], e) => {
    near[a].push(b)
    near[b].push(a)
    own[a].push(e)
    own[b].push(e)
  })
  const reach = Math.ceil(Math.sqrt(n)) + 1
  const key = (x: number, y: number): number => (x + reach) * (2 * reach + 1) + y + reach
  // From the most connected outwards, each next to those it is tied to.
  const hub = near.reduce((best, list, i) => (list.length > near[best].length ? i : best), 0)
  const order = [hub]
  const seen = new Set(order)
  for (let i = 0; i < order.length; i++) {
    for (const k of [...near[order[i]]].sort((a, b) => near[b].length - near[a].length)) {
      if (!seen.has(k)) {
        seen.add(k)
        order.push(k)
      }
    }
  }
  const start: Point[] = Array.from({ length: n }, () => ({ x: 0, y: 0 }))
  const used = new Set<number>()
  for (const i of order) {
    const placed = near[i].filter((k) => used.has(key(start[k].x, start[k].y)) && order.indexOf(k) < order.indexOf(i))
    const cx = placed.reduce((s, k) => s + start[k].x, 0) / (placed.length || 1)
    const cy = placed.reduce((s, k) => s + start[k].y, 0) / (placed.length || 1)
    let best: Point = { x: 0, y: 0 }
    let bestD = Infinity
    for (let x = -reach; x <= reach; x++) {
      for (let y = -reach; y <= reach; y++) {
        const d = (x - cx) ** 2 + ((y - cy) * 1.05) ** 2
        if (d < bestD && !used.has(key(x, y))) {
          best = { x, y }
          bestD = d
        }
      }
    }
    start[i] = best
    used.add(key(best.x, best.y))
  }

  const at = (p: Point): Point => ({ x: p.x * px, y: p.y * py })
  const hw = cell.w / 2 + 14
  const hh = cell.h / 2 + 14
  /** What is wrong with everything that touches the given things. */
  const cost = (pos: Point[], things: number[]): number => {
    let sum = 0
    const mine = new Set(things.flatMap((i) => own[i]))
    for (const e of mine) {
      const [a, b] = edges[e]
      const p = at(pos[a])
      const q = at(pos[b])
      sum += Math.hypot(pos[a].x - pos[b].x, pos[a].y - pos[b].y) ** 1.5
      for (let k = 0; k < n; k++) if (k !== a && k !== b && through(p, q, at(pos[k]), hw, hh)) sum += 6
      for (let f = 0; f < edges.length; f++) {
        if (f === e || (mine.has(f) && f < e)) continue
        const [c, d] = edges[f]
        const r = at(pos[c])
        const s = at(pos[d])
        if (c !== a && c !== b && d !== a && d !== b && crosses(p, q, r, s)) sum += 3
        // Their labels would be in one place.
        if (Math.abs(p.x + q.x - r.x - s.x) < 400 && Math.abs(p.y + q.y - r.y - s.y) < 100) sum += 1.5
      }
    }
    for (let e = 0; e < edges.length; e++) {
      if (mine.has(e)) continue
      const [a, b] = edges[e]
      for (const k of things) if (through(at(pos[a]), at(pos[b]), at(pos[k]), hw, hh)) sum += 6
    }
    // Together, and rather wide than tall.
    for (const k of things) sum += 0.04 * (pos[k].x ** 2 + 1.6 * pos[k].y ** 2)
    return sum
  }

  const all = Array.from({ length: n }, (_, i) => i)
  const perStep = ((2 * edges.length) / n + 1) * (n + edges.length) * 2
  const steps = n < 3 ? 0 : Math.round(Math.max(300, Math.min(12000, 4e6 / perStep)))
  let best = start
  let bestCost = cost(start, all)
  for (let run = 1; run <= 3; run++) {
    const rnd = random(run * 7919)
    const pos = start.map((p) => ({ ...p }))
    const who = new Map(pos.map((p, i) => [key(p.x, p.y), i]))
    let now = cost(pos, all)
    for (let s = 0; s < steps; s++) {
      const heat = 3 * (1 - s / steps) ** 2 + 0.01
      const i = Math.floor(rnd() * n)
      // Mostly next to somebody it is tied to; at times anywhere.
      const friend = pos[near[i][Math.floor(rnd() * near[i].length)]]
      const to =
        rnd() < 0.7
          ? { x: friend.x + Math.floor(rnd() * 3) - 1, y: friend.y + Math.floor(rnd() * 3) - 1 }
          : { x: Math.floor(rnd() * (2 * reach + 1)) - reach, y: Math.floor(rnd() * (2 * reach + 1)) - reach }
      if (Math.abs(to.x) > reach || Math.abs(to.y) > reach) continue
      const j = who.get(key(to.x, to.y))
      if (j === i) continue
      const from = pos[i]
      const things = j === undefined ? [i] : [i, j]
      const before = cost(pos, things)
      pos[i] = to
      if (j !== undefined) pos[j] = from
      const change = cost(pos, things) - before
      if (change <= 0 || rnd() < Math.exp(-change / heat)) {
        who.delete(key(from.x, from.y))
        who.set(key(to.x, to.y), i)
        if (j !== undefined) who.set(key(from.x, from.y), j)
        now += change
        if (now < bestCost - 1e-9) {
          bestCost = now
          best = pos.map((p) => ({ ...p }))
        }
      } else {
        pos[i] = from
        if (j !== undefined) pos[j] = to
      }
    }
  }
  return best.map(at)
}

/**
 * Arrange by the arrows: the given items, or else all cards and whatever is
 * connected. Locked and grouped things and those in frames stay in place.
 */
export function arrangeByLinks(items: CanvasItem[], only?: ReadonlySet<string>): CanvasItem[] {
  const frames = items.filter((i) => i.type === 'frame')
  const tied = new Set(items.flatMap((i) => (i.type === 'link' ? [endOf(i, 'from'), endOf(i, 'to')] : [])))
  const things = items.filter(
    (i) =>
      i.type !== 'link' && i.type !== 'frame' && i.type !== 'stroke' && !i.locked && !i.group &&
      (only ? only.has(i.id) : i.type === 'card' || tied.has(i.id)) &&
      !frames.some((f) => contains(f, i))
  )
  if (things.length < 2) return items
  const ids = new Set(things.map((i) => i.id))
  const merged = mergeLinks(items, ids)

  // Groups of what is connected.
  const index = new Map(things.map((i, n) => [i.id, n]))
  const pairs = new Map<string, Edge>()
  for (const i of merged) {
    if (i.type !== 'link') continue
    const a = index.get(endOf(i, 'from') ?? '')
    const b = index.get(endOf(i, 'to') ?? '')
    if (a !== undefined && b !== undefined && a !== b) pairs.set([a, b].sort((x, y) => x - y).join(' '), [a, b])
  }
  const edges = [...pairs.values()]
  const group = things.map((_, n) => n)
  const root = (n: number): number => (group[n] === n ? n : (group[n] = root(group[n])))
  for (const [a, b] of edges) group[root(a)] = root(b)
  const groups = new Map<number, number[]>()
  things.forEach((_, n) => groups.set(root(n), [...(groups.get(root(n)) ?? []), n]))

  // Each group on its own, from its corner.
  const blocks: Array<{ size: Cell; at: Array<[number, Point]> }> = []
  const loose: number[] = []
  for (const list of [...groups.values()].sort((a, b) => b.length - a.length)) {
    if (list.length === 1) {
      loose.push(list[0])
      continue
    }
    const local = new Map(list.map((n, k) => [n, k]))
    const inner = edges.filter(([a]) => local.has(a)).map(([a, b]): Edge => [local.get(a) ?? 0, local.get(b) ?? 0])
    const cell = { w: Math.max(...list.map((n) => things[n].w)), h: Math.max(...list.map((n) => things[n].h)) }
    const centers = placeGroup(list.length, inner, cell)
    // Tops in one line: cards of a row differ a little in height.
    const corners = centers.map((c, k) => ({ x: c.x - things[list[k]].w / 2, y: c.y - cell.h / 2 }))
    const box = union(corners.map((c, k) => ({ ...c, w: things[list[k]].w, h: things[list[k]].h }))) as Rect
    blocks.push({ size: box, at: corners.map((c, k) => [list[k], { x: c.x - box.x, y: c.y - box.y }]) })
  }
  const widest = Math.max(0, ...blocks.map((b) => b.size.w))
  if (loose.length > 0) {
    const w = Math.max(...loose.map((n) => things[n].w)) + LOOSE_GAP
    const h = Math.max(...loose.map((n) => things[n].h)) + LOOSE_GAP
    const columns = Math.min(loose.length, Math.max(1, widest > 0 ? Math.floor((widest + LOOSE_GAP) / w) : Math.ceil(Math.sqrt(loose.length))))
    blocks.push({
      size: { w: columns * w - LOOSE_GAP, h: Math.ceil(loose.length / columns) * h - LOOSE_GAP },
      at: loose.map((n, k) => [n, { x: (k % columns) * w, y: Math.floor(k / columns) * h }])
    })
  }

  // Groups in rows, about as wide as a window is.
  const area = blocks.reduce((s, b) => s + (b.size.w + GROUP_GAP) * (b.size.h + GROUP_GAP), 0)
  const limit = Math.max(widest, Math.sqrt(area * 1.6))
  const places = new Map<string, Point>()
  let [x, y, row] = [0, 0, 0]
  for (const b of blocks) {
    if (x > 0 && x + b.size.w > limit) {
      x = 0
      y += row + GROUP_GAP
      row = 0
    }
    for (const [n, p] of b.at) places.set(things[n].id, { x: x + p.x, y: y + p.y })
    x += b.size.w + GROUP_GAP
    row = Math.max(row, b.size.h)
  }

  // Where they were, unless something else is in the way there.
  const old = union(things) as Rect
  const size = union(things.map((i) => ({ ...(places.get(i.id) as Point), w: i.w, h: i.h }))) as Rect
  const links = linkShapes(items)
  const others = items.filter((i) => !ids.has(i.id) && i.type !== 'link').map((i) => itemBounds(i, links))
  let origin: Point = { x: old.x + old.w / 2 - size.w / 2, y: old.y + old.h / 2 - size.h / 2 }
  if (others.some((o) => intersects(inflate({ ...origin, w: size.w, h: size.h }, LOOSE_GAP), o))) {
    const rest = union(others) as Rect
    origin = { x: rest.x, y: rest.y + rest.h + GROUP_GAP }
  }
  return merged.map((i) => {
    const p = places.get(i.id)
    if (p) return { ...i, x: Math.round(origin.x + p.x), y: Math.round(origin.y + p.y) }
    // The places are chosen for straight lines.
    if (i.type === 'link' && !i.locked && ids.has(endOf(i, 'from') ?? '') && ids.has(endOf(i, 'to') ?? '')) return i.curve === 'straight' ? i : { ...i, curve: 'straight' }
    return i
  })
}

export type LayAs = 'grid' | 'row' | 'column'

/** Around a label between two things: some of the line has to be seen, too. */
const LABEL_ROOM = 70

/**
 * Put things in a grid, a row or a column, in the order they are read in.
 * Labels of the arrows among them fit into the gaps.
 */
export function layItems(items: CanvasItem[], ids: ReadonlySet<string>, as: LayAs, links: LinkShapes): CanvasItem[] {
  const list = units(items, ids, links)
  if (list.length < 2) return items
  const rows = lanes(list, 'y').map((r) => [...r].sort((a, b) => a.box.x - b.box.x))
  const order = as === 'column' && lanes(list, 'x').length === 1 ? [...list].sort((a, b) => a.box.y - b.box.y) : rows.flat()

  const owner = new Map<string, Unit>()
  for (const u of list) for (const id of u.ids) owner.set(id, u)
  const gap = { x: LOOSE_GAP, y: LOOSE_GAP }
  for (const i of items) {
    if (i.type !== 'link') continue
    const from = owner.get(endOf(i, 'from') ?? '')
    const to = owner.get(endOf(i, 'to') ?? '')
    if (!from || !to || from === to) continue
    const label = i.label.trim() ? labelSize(i.label) : { w: 0, h: 0 }
    gap.x = Math.max(gap.x, label.w + LABEL_ROOM)
    gap.y = Math.max(gap.y, label.h + LABEL_ROOM)
    // In a grid lines go aslant, too.
    if (as === 'grid') {
      gap.x = Math.max(gap.x, GAP_X)
      gap.y = Math.max(gap.y, GAP_Y)
    }
  }

  const n = order.length
  const columns = as === 'row' ? n : as === 'column' ? 1 : Math.ceil(Math.sqrt(n))
  const widths = Array.from({ length: columns }, (_, c) => Math.max(...order.filter((_u, k) => k % columns === c).map((u) => u.box.w)))
  const old = union(list.map((u) => u.box)) as Rect
  const places = new Map<Unit, Rect>()
  let y = 0
  for (let k = 0; k < n; k += columns) {
    const row = order.slice(k, k + columns)
    let x = 0
    row.forEach((u, c) => {
      places.set(u, { ...u.box, x, y })
      x += widths[c] + gap.x
    })
    y += Math.max(...row.map((u) => u.box.h)) + gap.y
  }
  const size = union([...places.values()]) as Rect
  const mine = new Set(list.flatMap((u) => [...u.ids]))
  const others = items
    .filter((i) => !mine.has(i.id) && i.type !== 'link' && i.type !== 'frame')
    .map((i) => itemBounds(i, links))
  // Where they were, or under everything else when that is in the way.
  let at: Point = { x: Math.round(old.x), y: Math.round(old.y) }
  if (others.some((o) => intersects({ ...size, ...at }, o))) {
    const rest = union([...others, old]) as Rect
    if (!others.some((o) => intersects(old, o))) at = { x: at.x, y: Math.round(rest.y + rest.h + GROUP_GAP / 2) }
  }
  for (const [u, r] of places) places.set(u, { ...r, x: r.x + at.x, y: r.y + at.y })
  return shiftUnits(items, places)
}

/** Whether something would be seen to move. */
export const changes = (before: CanvasItem[], after: CanvasItem[]): boolean =>
  before.length !== after.length ||
  after.some((i, n) => i !== before[n] && (i.type === 'link' || Math.abs(i.x - before[n].x) >= 1 || Math.abs(i.y - before[n].y) >= 1))
