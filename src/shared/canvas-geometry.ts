/**
 * Geometry of the canvas: where items are, what is under the pointer, how
 * things are moved, scaled, erased and connected. Pure functions, no DOM.
 */

import type { CanvasItem, LinkEnd, LinkItem, StrokeItem } from './canvas-types'

export interface Point {
  x: number
  y: number
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** A point of a stroke: position, and pressure 0..1. */
export type InkPoint = [x: number, y: number, p: number]

const PRECISION = 10
const round = (n: number): number => Math.round(n * 100) / 100

export const rectOf = (a: Point, b: Point): Rect => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  w: Math.abs(a.x - b.x),
  h: Math.abs(a.y - b.y)
})

export const inflate = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, w: r.w + d * 2, h: r.h + d * 2 })

export const intersects = (a: Rect, b: Rect): boolean =>
  a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h

export const contains = (outer: Rect, inner: Rect): boolean =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.w <= outer.x + outer.w &&
  inner.y + inner.h <= outer.y + outer.h

export const inRect = (p: Point, r: Rect): boolean =>
  p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h

export function union(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null
  let x1 = Infinity
  let y1 = Infinity
  let x2 = -Infinity
  let y2 = -Infinity
  for (const r of rects) {
    x1 = Math.min(x1, r.x)
    y1 = Math.min(y1, r.y)
    x2 = Math.max(x2, r.x + r.w)
    y2 = Math.max(y2, r.y + r.h)
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}

// --- Strokes ---

const decoded = new WeakMap<StrokeItem, InkPoint[]>()

/** Points of a stroke, relative to its corner. Do not change the result. */
export function strokePoints(item: StrokeItem): InkPoint[] {
  let points = decoded.get(item)
  if (!points) {
    points = item.points.split(';').map((s) => {
      const [x, y, p] = s.split(',')
      return [Number(x) / PRECISION, Number(y) / PRECISION, Number(p) / 100]
    })
    decoded.set(item, points)
  }
  return points
}

/** Corner, size and points of a stroke through the given points. */
export function strokeGeometry(points: InkPoint[]): Rect & { points: string } {
  const box = union(points.map(([x, y]) => ({ x, y, w: 0, h: 0 }))) ?? { x: 0, y: 0, w: 0, h: 0 }
  let last = ''
  const parts: string[] = []
  for (const [x, y, p] of points) {
    const at = `${Math.round((x - box.x) * PRECISION)},${Math.round((y - box.y) * PRECISION)}`
    // The pointer standing still adds nothing.
    if (at === last) continue
    last = at
    parts.push(`${at},${Math.round(Math.min(1, Math.max(0, p)) * 100)}`)
  }
  return { x: round(box.x), y: round(box.y), w: round(box.w), h: round(box.h), points: parts.join(';') }
}

const segmentDistance = (p: Point, a: Point, b: Point): number => {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = dx * dx + dy * dy
  const t = len === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len))
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

function lineDistance(p: Point, line: Point[]): number {
  if (line.length === 1) return Math.hypot(p.x - line[0].x, p.y - line[0].y)
  let best = Infinity
  for (let i = 1; i < line.length; i++) best = Math.min(best, segmentDistance(p, line[i - 1], line[i]))
  return best
}

function strokeDistance(item: StrokeItem, p: Point): number {
  const at = { x: p.x - item.x, y: p.y - item.y }
  const points = strokePoints(item)
  if (points.length === 1) return Math.hypot(at.x - points[0][0], at.y - points[0][1])
  let best = Infinity
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    best = Math.min(best, segmentDistance(at, { x: a[0], y: a[1] }, { x: b[0], y: b[1] }))
  }
  return best
}

/**
 * Rub a stroke out along a segment: what is left of it, as strokes of their
 * own. Null when the segment does not touch it.
 */
export function eraseStroke(
  item: StrokeItem,
  a: Point,
  b: Point,
  radius: number,
  newId: () => string
): StrokeItem[] | null {
  const reach = radius + item.size / 2
  if (!intersects(inflate(item, reach), rectOf(a, b))) return null
  const from = { x: a.x - item.x, y: a.y - item.y }
  const to = { x: b.x - item.x, y: b.y - item.y }
  // Points can be far apart (a straight line has two): cut finely enough.
  const step = Math.max(1, radius / 3)
  const dense: InkPoint[] = []
  for (const q of strokePoints(item)) {
    const prev = dense[dense.length - 1]
    if (prev) {
      const n = Math.min(2000, Math.floor(Math.hypot(q[0] - prev[0], q[1] - prev[1]) / step))
      for (let i = 1; i < n; i++) {
        const t = i / n
        dense.push([prev[0] + (q[0] - prev[0]) * t, prev[1] + (q[1] - prev[1]) * t, prev[2] + (q[2] - prev[2]) * t])
      }
    }
    dense.push(q)
  }
  const runs: InkPoint[][] = []
  let run: InkPoint[] = []
  let touched = false
  for (const q of dense) {
    if (segmentDistance({ x: q[0], y: q[1] }, from, to) <= reach) {
      touched = true
      if (run.length > 0) runs.push(run)
      run = []
    } else run.push(q)
  }
  if (!touched) return null
  if (run.length > 0) runs.push(run)
  return runs
    .filter((r) => r.length > 1)
    .map((r) => ({
      ...item,
      ...strokeGeometry(r.map(([x, y, p]) => [x + item.x, y + item.y, p])),
      id: newId()
    }))
}

// --- Links ---

export interface LinkShape {
  /** SVG path in canvas coordinates. */
  path: string
  /** Points along it, for hit tests and bounds. */
  line: Point[]
  /** Where its label is: the middle, or near it when something is there. */
  middle: Point
  start: Point
  end: Point
  /** Direction (radians) the line arrives at each end with. */
  startAngle: number
  endAngle: number
}

type Side = 'left' | 'right' | 'top' | 'bottom'
const NORMAL: Record<Side, Point> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 }
}

const center = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 })

/** The side of a rectangle that faces a point. */
function sideTo(r: Rect, p: Point): Side {
  const c = center(r)
  const dx = (p.x - c.x) / Math.max(1, r.w)
  const dy = (p.y - c.y) / Math.max(1, r.h)
  if (Math.abs(dx) > Math.abs(dy)) return dx < 0 ? 'left' : 'right'
  return dy < 0 ? 'top' : 'bottom'
}

/** Middle of a side, moved along it by `shift` (within the side). */
function sidePoint(r: Rect, side: Side, shift: number): Point {
  const c = center(r)
  if (side === 'left' || side === 'right') {
    const d = Math.max(-r.h * 0.4, Math.min(r.h * 0.4, shift))
    return { x: side === 'left' ? r.x : r.x + r.w, y: c.y + d }
  }
  const d = Math.max(-r.w * 0.4, Math.min(r.w * 0.4, shift))
  return { x: c.x + d, y: side === 'top' ? r.y : r.y + r.h }
}

/** Where a line that starts inside a rectangle leaves it. */
function exit(r: Rect, from: Point, dx: number, dy: number): Point {
  const tx = dx === 0 ? Infinity : ((dx > 0 ? r.x + r.w : r.x) - from.x) / dx
  const ty = dy === 0 ? Infinity : ((dy > 0 ? r.y + r.h : r.y) - from.y) / dy
  const t = Math.max(0, Math.min(tx, ty))
  return { x: from.x + dx * t, y: from.y + dy * t }
}

/**
 * Ends of a straight line from middle to middle, cut at the borders: lines of
 * many neighbours come in from their own directions, not all to one point.
 */
function straightEnds(from: Rect, to: Rect, shift: number): [Point, Point] | null {
  const a = center(from)
  const b = center(to)
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  if (len === 0 || intersects(from, to)) return null
  // The same side for both directions, or they would lie on each other.
  const flip = a.x > b.x || (a.x === b.x && a.y > b.y) ? -1 : 1
  const least = Math.min(...[from.w, from.h, to.w, to.h].filter((v) => v > 0), Infinity)
  const d = (Math.max(-least * 0.35, Math.min(least * 0.35, shift)) * flip) / len
  const nx = -(b.y - a.y) * d
  const ny = (b.x - a.x) * d
  const start = { x: a.x + nx, y: a.y + ny }
  const end = { x: b.x + nx, y: b.y + ny }
  return [
    from.w === 0 && from.h === 0 ? a : exit(from, start, b.x - a.x, b.y - a.y),
    to.w === 0 && to.h === 0 ? b : exit(to, end, a.x - b.x, a.y - b.y)
  ]
}

/** The line of a link between two rectangles (a free end has no size). */
export function linkShape(from: Rect, to: Rect, curve: LinkItem['curve'], shift = 0): LinkShape {
  const a = center(from)
  const b = center(to)
  const fromFree = from.w === 0 && from.h === 0
  const toFree = to.w === 0 && to.h === 0
  const sideA = fromFree ? null : sideTo(from, b)
  const sideB = toFree ? null : sideTo(to, a)
  const cut = curve === 'straight' ? straightEnds(from, to, shift) : null
  const start = cut ? cut[0] : sideA ? sidePoint(from, sideA, shift) : a
  const end = cut ? cut[1] : sideB ? sidePoint(to, sideB, shift) : b

  if (curve === 'straight') {
    const angle = Math.atan2(end.y - start.y, end.x - start.x)
    return {
      path: `M${round(start.x)},${round(start.y)}L${round(end.x)},${round(end.y)}`,
      line: [start, end],
      middle: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
      start,
      end,
      startAngle: angle + Math.PI,
      endAngle: angle
    }
  }

  const reach = Math.max(24, Math.min(160, Math.hypot(end.x - start.x, end.y - start.y) * 0.4))
  const control = (p: Point, side: Side | null, other: Point): Point => {
    if (side) return { x: p.x + NORMAL[side].x * reach, y: p.y + NORMAL[side].y * reach }
    return { x: p.x + (other.x - p.x) / 3, y: p.y + (other.y - p.y) / 3 }
  }
  return bezier(start, control(start, sideA, end), control(end, sideB, start), end)
}

function bezier(start: Point, c1: Point, c2: Point, end: Point): LinkShape {
  const at = (t: number): Point => {
    const u = 1 - t
    const k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
    return {
      x: k[0] * start.x + k[1] * c1.x + k[2] * c2.x + k[3] * end.x,
      y: k[0] * start.y + k[1] * c1.y + k[2] * c2.y + k[3] * end.y
    }
  }
  const f = (p: Point): string => `${round(p.x)},${round(p.y)}`
  return {
    path: `M${f(start)}C${f(c1)} ${f(c2)} ${f(end)}`,
    line: Array.from({ length: 21 }, (_, i) => at(i / 20)),
    middle: at(0.5),
    start,
    end,
    startAngle: Math.atan2(start.y - c1.y, start.x - c1.x),
    endAngle: Math.atan2(end.y - c2.y, end.x - c2.x)
  }
}

type LinkedItem = Exclude<CanvasItem, LinkItem>

/** Things with a text of their own, which a line should not go through. */
const isObstacle = (i: CanvasItem): i is LinkedItem => i.type === 'card' || i.type === 'chapter' || i.type === 'note'

const boxOfLine = (line: Point[]): Rect => union(line.map((p) => ({ ...p, w: 0, h: 0 }))) as Rect

/** How many of the things a line goes through. */
function hits(line: Point[], things: Rect[], margin: number): number {
  const near = boxOfLine(line)
  let n = 0
  for (const r of things) {
    const box = inflate(r, margin)
    if (intersects(near, box) && line.some((p, i) => i > 0 && segmentHits(line[i - 1], p, box))) n++
  }
  return n
}

/**
 * A line that goes through other things, led around them in an arc: along a
 * row forth above it and back below it, along a column on its two sides.
 */
function detour(shape: LinkShape, from: Rect, to: Rect, things: Rect[]): LinkShape {
  if (things.length === 0) return shape
  let least = hits(shape.line, things, 0)
  if (least === 0) return shape
  const a = center(from)
  const b = center(to)
  const axis = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? 'x' : 'y'
  const span = Math.abs(b[axis] - a[axis])
  const forth = b[axis] > a[axis]
  const sides: Side[] = axis === 'x' ? ['top', 'bottom'] : ['right', 'left']
  if (!forth) sides.reverse()
  // The nearer the other end, the farther out on the side: arcs do not cross.
  const port = (r: Rect, sign: number): number => {
    const size = axis === 'x' ? r.w : r.h
    return sign * size * (0.08 + 0.3 / (1 + span / 900))
  }
  const way = forth ? 1 : -1
  let best = shape
  for (const k of [0, 1, 2, 3, 4]) {
    for (const side of sides) {
      const reach = (60 + span * 0.17) * 1.45 ** k
      const start = sidePoint(from, side, port(from, way))
      const end = sidePoint(to, side, port(to, -way))
      // Both ends of the arc come from one height, however the things stand.
      const cross = axis === 'x' ? 'y' : 'x'
      const sign = side === 'top' || side === 'left' ? -1 : 1
      const level = (sign < 0 ? Math.min(start[cross], end[cross]) : Math.max(start[cross], end[cross])) + sign * reach
      const arc = bezier(start, { ...start, [cross]: level }, { ...end, [cross]: level }, end)
      const n = hits(arc.line, things, 8)
      if (n < least) {
        least = n
        best = arc
      }
      if (least === 0) return best
    }
  }
  return best
}

/** Two strokes of an arrowhead at a point the line arrives at. */
export function arrowHead(at: Point, angle: number, size: number): string {
  const len = 7 + size * 2.2
  const wing = (d: number): string =>
    `${round(at.x - len * Math.cos(angle + d))},${round(at.y - len * Math.sin(angle + d))}`
  return `M${wing(0.45)}L${round(at.x)},${round(at.y)}L${wing(-0.45)}`
}

/** Lines of all links by id; several between the same two items are spread. */
export function linkShapes(items: CanvasItem[]): Map<string, LinkShape> {
  const byId = new Map(items.map((i) => [i.id, i]))
  const rectAt = (end: LinkEnd): Rect | null => {
    if (!('item' in end)) return { x: end.x, y: end.y, w: 0, h: 0 }
    const item = byId.get(end.item)
    return item && item.type !== 'link' ? item : null
  }
  const pairs = new Map<string, LinkItem[]>()
  for (const i of items) {
    if (i.type !== 'link') continue
    const key =
      'item' in i.from && 'item' in i.to ? [i.from.item, i.to.item].sort().join(' ') : i.id
    const list = pairs.get(key)
    if (list) list.push(i)
    else pairs.set(key, [i])
  }
  const out = new Map<string, LinkShape>()
  const obstacles = items.filter(isObstacle)
  /** Of arrows side by side: the way out, where the label of each goes. */
  const aside = new Map<string, Point>()
  for (const list of pairs.values()) {
    list.forEach((link, n) => {
      const from = rectAt(link.from)
      const to = rectAt(link.to)
      if (!from || !to) return
      const shift = (n - (list.length - 1) / 2) * 34
      const plain = linkShape(from, to, link.curve, shift)
      const tied = 'item' in link.from && 'item' in link.to
      const between = tied ? obstacles.filter((o) => o !== from && o !== to && !intersects(o, from) && !intersects(o, to)) : []
      const shape = detour(plain, from, to, between)
      out.set(link.id, shape)
      if (shape !== plain || link.curve !== 'straight' || list.length < 2 || (n > 0 && n < list.length - 1)) return
      const other = linkShape(from, to, link.curve, -shift)
      const dx = shape.start.x + shape.end.x - other.start.x - other.end.x
      const dy = shape.start.y + shape.end.y - other.start.y - other.end.y
      const len = Math.hypot(dx, dy)
      if (len > 0) aside.set(link.id, { x: dx / len, y: dy / len })
    })
  }
  placeLabels(items, out, aside)
  return out
}

/** What an arrow says, one by one: "friend, best friend" is one thing, said twice. */
export function labelParts(label: string): string[] {
  const words = (s: string): string[] => s.toLowerCase().split(/\s+/)
  const parts = label.split(/,\s+/).map((x) => x.trim()).filter(Boolean)
  return parts.filter((p, i) =>
    parts.every((q, j) => {
      if (i === j || !words(p).every((w) => words(q).includes(w))) return true
      // Of two with the same words the first is kept, else the fuller one.
      return words(q).every((w) => words(p).includes(w)) && i < j
    })
  )
}

const SHORT_LABEL = 40

/** What is written on the arrow: a long list is cut, and the rest counted. */
export function shortLabel(label: string): { text: string; more: number } {
  if (label.length <= SHORT_LABEL) return { text: label, more: 0 }
  const parts = labelParts(label)
  let n = 1
  while (n < parts.length && parts.slice(0, n + 1).join(', ').length <= SHORT_LABEL) n++
  return { text: parts.slice(0, n).join(', '), more: parts.length - n }
}

/** As in canvas.css: the widest a label gets, its padding and line. */
const LABEL = { width: 200, padX: 20, padY: 8, line: 18, char: 7.2, lines: 3 }

/** About the size of a label (the text is not measured here). */
export function labelSize(label: string): { w: number; h: number } {
  const room = LABEL.width - LABEL.padX
  const { text, more } = shortLabel(label)
  let lines = 1
  let width = 0
  let widest = 0
  for (const word of (more > 0 ? `${text} +${more}` : text).split(/\s+/)) {
    const w = word.length * LABEL.char
    if (width > 0 && width + LABEL.char + w > room) {
      lines++
      width = 0
    }
    width += (width > 0 ? LABEL.char : 0) + w
    widest = Math.max(widest, Math.min(room, width))
  }
  return { w: widest + LABEL.padX, h: Math.min(LABEL.lines, lines) * LABEL.line + LABEL.padY }
}

const alongLine = (line: Point[], t: number): Point => {
  const at = t * (line.length - 1)
  const i = Math.min(line.length - 2, Math.floor(at))
  const k = at - i
  return { x: line[i].x + (line[i + 1].x - line[i].x) * k, y: line[i].y + (line[i + 1].y - line[i].y) * k }
}

const shared = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))

const LABEL_PLACES = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.18, 0.82]
/** With more labels than that they stay in the middle: this runs at every move. */
const MAX_PLACED_LABELS = 200

/** Move labels along their lines, off the cards and off each other. */
function placeLabels(items: CanvasItem[], shapes: Map<string, LinkShape>, aside: ReadonlyMap<string, Point>): void {
  const labels = items.filter((i): i is LinkItem => i.type === 'link' && i.label.trim() !== '' && shapes.has(i.id))
  if (labels.length === 0 || labels.length > MAX_PLACED_LABELS) return
  const solid = items.filter((i) => i.type !== 'link' && i.type !== 'frame' && i.type !== 'stroke')
  // Lines of the others count too, while there are few enough to look at.
  const lines = shapes.size <= 60 ? [...shapes] : []
  const placed: Rect[] = []
  for (const link of labels) {
    const shape = shapes.get(link.id) as LinkShape
    const { w, h } = labelSize(link.label)
    const way = union(shape.line.map((p) => ({ ...p, w: 0, h: 0 }))) as Rect
    const near = inflate(way, Math.max(w, h))
    const cards = solid.filter((i) => intersects(i, near))
    const own = lines.filter(([id, s]) => id !== link.id && s.line.some((p, i) => i > 0 && intersects(rectOf(s.line[i - 1], p), near)))
    // Beside its line, not on it: it is clear which of the two it belongs to.
    const out = aside.get(link.id) ?? { x: 0, y: 0 }
    const off = aside.has(link.id) ? (Math.abs(out.x) * w + Math.abs(out.y) * h) / 2 + 3 : 0
    let best = shape.middle
    let least = Infinity
    for (const t of LABEL_PLACES) {
      const on = alongLine(shape.line, t)
      const p = { x: on.x + out.x * off, y: on.y + out.y * off }
      const box = { x: p.x - w / 2, y: p.y - h / 2, w, h }
      let cost = Math.abs(t - 0.5) * w * h * 0.2
      for (const c of cards) cost += shared(box, c) * 2
      for (const l of placed) cost += shared(inflate(box, 3), l) * 3
      for (const [, s] of own) if (s.line.some((q, i) => i > 0 && segmentHits(s.line[i - 1], q, box))) cost += w * h * 0.25
      if (cost < least) {
        least = cost
        best = p
      }
    }
    placed.push({ x: best.x - w / 2, y: best.y - h / 2, w, h })
    shapes.set(link.id, { ...shape, middle: best })
  }
}

/** Whether a segment passes through a rectangle. */
function segmentHits(a: Point, b: Point, r: Rect): boolean {
  if (!intersects(rectOf(a, b), r)) return false
  if (inRect(a, r) || inRect(b, r)) return true
  const at = (x: number, y: number): number => (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)
  const corners = [at(r.x, r.y), at(r.x + r.w, r.y), at(r.x, r.y + r.h), at(r.x + r.w, r.y + r.h)]
  return corners.some((c) => c > 0) && corners.some((c) => c < 0)
}

// --- Items ---

export type LinkShapes = ReadonlyMap<string, LinkShape>

/** What an item takes up, with the thickness of its line. */
export function itemBounds(item: CanvasItem, links: LinkShapes): Rect {
  if (item.type === 'link') {
    const shape = links.get(item.id)
    if (!shape) return { x: 0, y: 0, w: 0, h: 0 }
    return union(shape.line.map((p) => ({ ...p, w: 0, h: 0 }))) as Rect
  }
  if (item.type === 'stroke') return inflate(item, item.size / 2)
  return { x: item.x, y: item.y, w: item.w, h: item.h }
}

/** Height of the strip a frame's title is in, above the frame; zoomed out, it stays so on screen. */
export const FRAME_TITLE_HEIGHT = 26

/** Whether a point is on an item; `slack` — how near a thin line counts. */
export function hitItem(item: CanvasItem, p: Point, slack: number, links: LinkShapes, zoom = 1): boolean {
  switch (item.type) {
    case 'stroke':
      return (
        inRect(p, inflate(item, item.size / 2 + slack)) && strokeDistance(item, p) <= item.size / 2 + slack
      )
    case 'link': {
      const shape = links.get(item.id)
      return shape !== undefined && lineDistance(p, shape.line) <= item.size / 2 + slack
    }
    case 'frame': {
      // Its inside belongs to what is in it: the border and the title hold it.
      const h = FRAME_TITLE_HEIGHT / Math.min(1, zoom)
      if (inRect(p, { x: item.x, y: item.y - h, w: item.w, h })) return true
      return inRect(p, inflate(item, slack)) && !inRect(p, inflate(item, -slack))
    }
    case 'shape': {
      if (!inRect(p, inflate(item, slack + item.size / 2))) return false
      const inside = insideShape(item, p, 0)
      if (item.fill || hasText(item.doc.content)) return inside
      const d = slack + item.size / 2
      return insideShape(item, p, d) && !insideShape(item, p, -d)
    }
    default:
      return inRect(p, item)
  }
}

const hasText = (nodes: Array<{ type: string; content?: unknown[] }>): boolean =>
  nodes.some((n) => n.type === 'text' || (n.content ? hasText(n.content as typeof nodes) : false))

/** Inside a shape grown by `d` (an outline test uses it both ways). */
function insideShape(item: Rect & { shape: string }, p: Point, d: number): boolean {
  const r = inflate(item, d)
  if (r.w <= 0 || r.h <= 0 || !inRect(p, r)) return false
  const u = (p.x - r.x) / r.w
  const v = (p.y - r.y) / r.h
  if (item.shape === 'ellipse') return (u - 0.5) ** 2 + (v - 0.5) ** 2 <= 0.25
  if (item.shape === 'diamond') return Math.abs(u - 0.5) + Math.abs(v - 0.5) <= 0.5
  if (item.shape === 'triangle') return Math.abs(u - 0.5) <= v / 2
  return true
}

/** Whether a rubber moved from one point to another touches an arrow or an empty shape. */
export function rubbed(item: CanvasItem, a: Point, b: Point, radius: number, links: LinkShapes): boolean {
  if (item.type !== 'link' && (item.type !== 'shape' || hasText(item.doc.content))) return false
  // A quick hand leaves long steps: look along the way, not at its end only.
  const n = Math.max(1, Math.min(500, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / Math.max(1, radius / 2))))
  for (let i = 0; i <= n; i++) {
    const p = { x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }
    if (hitItem(item, p, radius, links)) return true
  }
  return false
}

/** The topmost item at a point. */
export function itemAt(
  items: CanvasItem[],
  p: Point,
  slack: number,
  links: LinkShapes,
  accept: (item: CanvasItem) => boolean = () => true,
  zoom = 1
): CanvasItem | null {
  for (let i = items.length - 1; i >= 0; i--) {
    if (accept(items[i]) && hitItem(items[i], p, slack, links, zoom)) return items[i]
  }
  return null
}

/** Ids with the rest of their groups. */
export function withGroups(items: CanvasItem[], ids: ReadonlySet<string>): Set<string> {
  const groups = new Set(items.filter((i) => i.group && ids.has(i.id)).map((i) => i.group))
  const out = new Set(ids)
  if (groups.size > 0) for (const i of items) if (i.group && groups.has(i.group)) out.add(i.id)
  return out
}

/** Ids of what is moved with the given items: frames take what is in them. */
export function movedWith(items: CanvasItem[], ids: ReadonlySet<string>, links: LinkShapes): Set<string> {
  const out = new Set(ids)
  // Frames in frames: until nothing new is taken along.
  for (let size = -1; size !== out.size; ) {
    size = out.size
    const frames = items.filter((i) => i.type === 'frame' && out.has(i.id))
    for (const i of items) {
      if (out.has(i.id) || i.locked) continue
      const box = itemBounds(i, links)
      if (frames.some((f) => contains(f, box))) out.add(i.id)
    }
  }
  return out
}

const moveEnd = (end: LinkEnd, dx: number, dy: number): LinkEnd =>
  'item' in end ? end : { x: round(end.x + dx), y: round(end.y + dy) }

export function moveItem(item: CanvasItem, dx: number, dy: number): CanvasItem {
  if (item.type === 'link') {
    if ('item' in item.from && 'item' in item.to) return item
    return { ...item, from: moveEnd(item.from, dx, dy), to: moveEnd(item.to, dx, dy) }
  }
  const moved = { ...item, x: round(item.x + dx), y: round(item.y + dy) }
  // Same points: no need to read them again.
  if (item.type === 'stroke') decoded.set(moved as StrokeItem, strokePoints(item))
  return moved
}

/** Smallest size an item can be given. */
export const MIN_ITEM = 8

/** Fit an item that was in `from` into `to`: position, size, strokes. */
export function scaleItem(item: CanvasItem, from: Rect, to: Rect): CanvasItem {
  const kx = from.w > 0 ? to.w / from.w : 1
  const ky = from.h > 0 ? to.h / from.h : 1
  const px = (x: number): number => round(to.x + (x - from.x) * kx)
  const py = (y: number): number => round(to.y + (y - from.y) * ky)
  if (item.type === 'link') {
    const end = (e: LinkEnd): LinkEnd => ('item' in e ? e : { x: px(e.x), y: py(e.y) })
    return { ...item, from: end(item.from), to: end(item.to) }
  }
  if (item.type === 'stroke') {
    const points = strokePoints(item).map(
      ([x, y, p]): InkPoint => [px(x + item.x), py(y + item.y), p]
    )
    return { ...item, ...strokeGeometry(points) }
  }
  return {
    ...item,
    x: px(item.x),
    y: py(item.y),
    w: Math.max(MIN_ITEM, round(item.w * kx)),
    h: Math.max(MIN_ITEM, round(item.h * ky))
  }
}

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

/** A rectangle with one of its handles dragged by (dx, dy). */
export function resizeRect(r: Rect, handle: Handle, dx: number, dy: number, keepRatio: boolean): Rect {
  let { w, h } = r
  if (handle.includes('e')) w = r.w + dx
  if (handle.includes('w')) w = r.w - dx
  if (handle.includes('s')) h = r.h + dy
  if (handle.includes('n')) h = r.h - dy
  w = Math.max(MIN_ITEM, w)
  h = Math.max(MIN_ITEM, h)
  if (keepRatio && r.w > 0 && r.h > 0) {
    const k = handle.length === 2 ? Math.max(w / r.w, h / r.h) : handle === 'e' || handle === 'w' ? w / r.w : h / r.h
    w = Math.max(MIN_ITEM, r.w * k)
    h = Math.max(MIN_ITEM, r.h * k)
  }
  return {
    x: handle.includes('w') ? r.x + r.w - w : r.x,
    y: handle.includes('n') ? r.y + r.h - h : r.y,
    w,
    h
  }
}

// --- Aligning ---

export type AlignTo = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom'

export interface Unit {
  ids: Set<string>
  box: Rect
}

/** Boxes that keep together: a group is aligned as one thing, a frame with what is in it. */
export function units(items: CanvasItem[], ids: ReadonlySet<string>, links: LinkShapes): Unit[] {
  const out: Unit[] = []
  const taken = new Set<string>()
  // The outer of two frames first: the inner one goes with it.
  const frames = items.filter((i) => i.type === 'frame' && ids.has(i.id) && !i.locked).sort((a, b) => b.w * b.h - a.w * a.h)
  for (const f of frames) {
    if (taken.has(f.id)) continue
    const inside = [...movedWith(items, new Set([f.id]), links)].filter((id) => !taken.has(id))
    inside.forEach((id) => taken.add(id))
    out.push({ ids: new Set(inside), box: itemBounds(f, links) })
  }
  const byKey = new Map<string, CanvasItem[]>()
  for (const i of items) {
    if (!ids.has(i.id) || taken.has(i.id) || i.type === 'link' || i.locked) continue
    const key = i.group ?? i.id
    byKey.set(key, [...(byKey.get(key) ?? []), i])
  }
  for (const list of byKey.values()) {
    out.push({ ids: new Set(list.map((i) => i.id)), box: union(list.map((i) => itemBounds(i, links))) as Rect })
  }
  return out
}

type Axis = 'x' | 'y'
const sizeOf = (axis: Axis): 'w' | 'h' => (axis === 'x' ? 'w' : 'h')
/** Left between things that would otherwise be put on each other. */
const ALIGN_GAP = 40

/** Rows (along y) or columns (along x): things that share at least half of their extent. */
export function lanes(list: Unit[], axis: Axis): Unit[][] {
  const size = sizeOf(axis)
  const out: Array<{ from: number; to: number; units: Unit[] }> = []
  for (const u of [...list].sort((a, b) => a.box[axis] - b.box[axis])) {
    const from = u.box[axis]
    const to = from + u.box[size]
    const lane = out.find((l) => Math.min(to, l.to) - Math.max(from, l.from) >= Math.min(to - from, l.to - l.from) / 2)
    if (lane) {
      lane.units.push(u)
      lane.from = Math.min(lane.from, from)
      lane.to = Math.max(lane.to, to)
    } else out.push({ from, to, units: [u] })
  }
  return out.map((l) => l.units)
}

const boxOf = (list: Unit[]): Rect => union(list.map((u) => u.box)) as Rect
const overlap = (a: Rect, b: Rect): boolean => shared(a, b) > 0
const moved = (r: Rect, axis: Axis, d: number): Rect => (axis === 'x' ? { ...r, x: r.x + d } : { ...r, y: r.y + d })

export const shiftUnits = (items: CanvasItem[], places: Map<Unit, Rect>): CanvasItem[] => {
  const shifts = new Map<string, [number, number]>()
  for (const [u, to] of places) {
    const d: [number, number] = [to.x - u.box.x, to.y - u.box.y]
    if (d[0] !== 0 || d[1] !== 0) for (const id of u.ids) shifts.set(id, d)
  }
  return items.map((i) => {
    const d = shifts.get(i.id)
    return d ? moveItem(i, d[0], d[1]) : i
  })
}

/**
 * Put things on one edge or middle line. Things of one row cannot all stand
 * on the left edge without lying on each other: with several rows each row
 * goes there as it is, like lines of a text; a single one stays.
 */
export function alignItems(
  items: CanvasItem[],
  ids: ReadonlySet<string>,
  to: AlignTo,
  links: LinkShapes
): CanvasItem[] {
  const list = units(items, ids, links)
  if (list.length < 2) return items
  const all = boxOf(list)
  const axis: Axis = to === 'left' || to === 'right' || to === 'centerX' ? 'x' : 'y'
  const across: Axis = axis === 'x' ? 'y' : 'x'
  const size = sizeOf(axis)
  const place = (box: Rect): number =>
    to === 'left' || to === 'top'
      ? all[axis] - box[axis]
      : to === 'right' || to === 'bottom'
        ? all[axis] + all[size] - box[axis] - box[size]
        : all[axis] + all[size] / 2 - box[axis] - box[size] / 2
  const places = new Map(list.map((u) => [u, moved(u.box, axis, place(u.box))]))
  const piled = list.some((a, i) =>
    list.some((b, j) => j > i && !overlap(a.box, b.box) && overlap(places.get(a) as Rect, places.get(b) as Rect))
  )
  if (!piled) return shiftUnits(items, places)

  const rows = lanes(list, across)
  if (rows.length === 1) return items
  let end = -Infinity
  for (const block of rows) {
    const box = boxOf(block)
    // Rows stay at their height, unless one would come onto the other.
    const start = end <= box[across] ? box[across] : end + ALIGN_GAP
    for (const u of block) places.set(u, moved(moved(u.box, axis, place(box)), across, start - box[across]))
    end = start + box[sizeOf(across)]
  }
  return shiftUnits(items, places)
}

/**
 * Equal gaps between things, the outer ones staying where they are. In a
 * table of things the gaps are those between its columns (or rows).
 */
export function distributeItems(
  items: CanvasItem[],
  ids: ReadonlySet<string>,
  axis: 'x' | 'y',
  links: LinkShapes
): CanvasItem[] {
  const list = units(items, ids, links)
  if (list.length < 3) return items
  const size = sizeOf(axis)
  const rows = lanes(list, axis === 'x' ? 'y' : 'x')
  const columns = lanes(list, axis)
  // One under another: there are no gaps across to make equal.
  if (columns.length === 1 && rows.length === list.length) return items
  const places = new Map<Unit, Rect>()
  const spread = (blocks: Unit[][]): void => {
    const sorted = blocks.map((units) => ({ units, box: boxOf(units) })).sort((a, b) => a.box[axis] - b.box[axis])
    const all = union(sorted.map((b) => b.box)) as Rect
    const free = all[size] - sorted.reduce((sum, b) => sum + b.box[size], 0)
    // Too close for that: they move apart instead of lying on each other.
    const gap = free > 0 ? free / (sorted.length - 1) : ALIGN_GAP
    let at = all[axis]
    for (const { units, box } of sorted) {
      for (const u of units) places.set(u, moved(u.box, axis, at - box[axis]))
      at += box[size] + gap
    }
  }
  if (rows.length === 1 || rows.every((r) => r.length === 1)) spread(list.map((u) => [u]))
  else if (columns.length > 2) spread(columns)
  else for (const row of rows) if (row.length > 2) spread(row.map((u) => [u]))
  return shiftUnits(items, places)
}

export interface Guide {
  axis: 'x' | 'y'
  at: number
  from: number
  to: number
}

/**
 * How far to nudge a moved box so that an edge or its middle lines up with
 * that of another box within `reach`, and the lines to show for it.
 */
export function snapToBoxes(box: Rect, others: Rect[], reach: number): { dx: number; dy: number; guides: Guide[] } {
  const out = { dx: 0, dy: 0, guides: [] as Guide[] }
  for (const axis of ['x', 'y'] as const) {
    const size = axis === 'x' ? 'w' : 'h'
    const cross = axis === 'x' ? 'y' : 'x'
    const crossSize = axis === 'x' ? 'h' : 'w'
    const marks = (r: Rect): number[] => [r[axis], r[axis] + r[size] / 2, r[axis] + r[size]]
    let best: { d: number; at: number; other: Rect } | null = null
    for (const other of others) {
      for (const m of marks(other)) {
        for (const own of marks(box)) {
          const d = m - own
          if (Math.abs(d) <= reach && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: m, other }
        }
      }
    }
    if (!best) continue
    if (axis === 'x') out.dx = best.d
    else out.dy = best.d
    out.guides.push({
      axis,
      at: best.at,
      from: Math.min(box[cross], best.other[cross]),
      to: Math.max(box[cross] + box[crossSize], best.other[cross] + best.other[crossSize])
    })
  }
  return out
}

// --- Order and copies ---

/** Bring items to the front or send them to the back, keeping their order. */
export function reorder(items: CanvasItem[], ids: ReadonlySet<string>, to: 'front' | 'back'): CanvasItem[] {
  const picked = items.filter((i) => ids.has(i.id))
  const rest = items.filter((i) => !ids.has(i.id))
  return to === 'front' ? [...rest, ...picked] : [...picked, ...rest]
}

/** Copies with ids of their own; arrows and groups point to the copies. */
export function copyItems(items: CanvasItem[], dx: number, dy: number, newId: () => string): CanvasItem[] {
  const ids = new Map(items.map((i) => [i.id, newId()]))
  const groups = new Map<string, string>()
  const out: CanvasItem[] = []
  for (const item of items) {
    const copy = { ...moveItem(item, dx, dy), id: ids.get(item.id) as string }
    delete copy.locked
    if (item.group) {
      if (!groups.has(item.group)) groups.set(item.group, newId())
      copy.group = groups.get(item.group)
    }
    if (copy.type === 'link') {
      const end = (e: LinkEnd): LinkEnd | null => {
        if (!('item' in e)) return e
        const id = ids.get(e.item)
        return id ? { item: id } : null
      }
      const from = end(copy.from)
      const to = end(copy.to)
      if (!from || !to) continue
      out.push({ ...copy, from, to })
    } else out.push(copy)
  }
  return out
}
