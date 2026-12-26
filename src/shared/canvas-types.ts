/**
 * Canvas: a free-form board of a book, stored as canvases/<node id>.json.
 *
 * Everything on it (strokes, shapes, texts, notes, story cards, chapters,
 * pictures, arrows, frames) is one flat list of items, back to front. A story
 * card or a chapter is only referenced here: what it says lives elsewhere, so
 * it reads the same on every canvas.
 */

import { IMAGE_SRC_PATTERN } from './image-types'
import type { ProseMirrorNode } from './project-types'

export const CANVAS_VERSION = 1
/** A canvas beyond this is not something the app can have made. */
export const MAX_CANVAS_ITEMS = 100000

/** Colors that follow the theme; anything else is a fixed #rrggbb. */
export const CANVAS_PALETTE = [
  'ink',
  'gray',
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'purple',
  'pink'
] as const
export type PaletteColor = (typeof CANVAS_PALETTE)[number]
export type CanvasColor = PaletteColor | `#${string}`

export type Brush = 'pen' | 'pencil' | 'marker'
export type ShapeKind = 'rect' | 'round' | 'ellipse' | 'diamond' | 'triangle'
export type TextAlignment = 'left' | 'center' | 'right'
export type LinkArrows = 'none' | 'end' | 'both'
export type LinkCurve = 'curve' | 'straight'

/** A small rich text: paragraphs, lists, bold/italic/underline/strike. */
export interface RichDoc {
  type: 'doc'
  content: ProseMirrorNode[]
}

export interface TextLook {
  fontFamily: string
  fontSize: number
  color: CanvasColor
  align: TextAlignment
}

interface ItemBase {
  id: string
  x: number
  y: number
  w: number
  h: number
  /** Items with the same group are selected and moved together. */
  group?: string
  /** A locked item stays put until it is unlocked. */
  locked?: boolean
}

export interface StrokeItem extends ItemBase {
  type: 'stroke'
  brush: Brush
  /** "x,y,p;…": tenths of a unit from the item's corner, pressure 0..100. */
  points: string
  color: CanvasColor
  size: number
  /** 0..1 */
  opacity: number
  /** 0..1: how much a shaky hand is evened out. */
  smooth: number
  /** The device gave no pressure: the width follows the speed instead. */
  simulate: boolean
}

export interface ShapeItem extends ItemBase, TextLook {
  type: 'shape'
  shape: ShapeKind
  stroke: CanvasColor
  fill: CanvasColor | null
  size: number
  dash: boolean
  opacity: number
  doc: RichDoc
}

export interface TextItem extends ItemBase, TextLook {
  type: 'text'
  doc: RichDoc
}

export interface NoteItem extends ItemBase, TextLook {
  type: 'note'
  fill: CanvasColor
  doc: RichDoc
}

export interface CardItem extends ItemBase {
  type: 'card'
  cardId: string
}

export interface ChapterItem extends ItemBase {
  type: 'chapter'
  docId: string
}

export interface ImageItem extends ItemBase {
  type: 'image'
  /** `images/<file>` — see @shared/image-types. */
  src: string
}

export interface FrameItem extends ItemBase {
  type: 'frame'
  title: string
  color: CanvasColor
}

/** An end of an arrow: attached to an item, or a free point. */
export type LinkEnd = { item: string } | { x: number; y: number }

/** x, y, w, h are unused (0): a link is where its ends are. */
export interface LinkItem extends ItemBase {
  type: 'link'
  from: LinkEnd
  to: LinkEnd
  label: string
  color: CanvasColor
  size: number
  dash: boolean
  arrows: LinkArrows
  curve: LinkCurve
}

export type CanvasItem =
  | StrokeItem
  | ShapeItem
  | TextItem
  | NoteItem
  | CardItem
  | ChapterItem
  | ImageItem
  | FrameItem
  | LinkItem

export type RichItem = ShapeItem | TextItem | NoteItem

export interface CanvasDoc {
  version: number
  items: CanvasItem[]
}

/** Where something is put on canvases. */
export interface CanvasPlace {
  canvasId: string
  itemId: string
}

export const emptyRich = (): RichDoc => ({ type: 'doc', content: [{ type: 'paragraph' }] })

/** Paragraphs of a plain text as a rich one. */
export function richFromText(text: string): RichDoc {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  return {
    type: 'doc',
    content: lines.map((line) =>
      line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' }
    )
  }
}

/** Plain text of a rich one. */
export function richText(doc: RichDoc): string {
  const out: string[] = []
  const walk = (nodes: ProseMirrorNode[]): void => {
    for (const n of nodes) {
      if (n.type === 'text') out.push(n.text ?? '')
      else if (n.type === 'hardBreak') out.push('\n')
      if (n.content) walk(n.content)
      if (n.type === 'paragraph') out.push('\n')
    }
  }
  walk(doc.content)
  return out.join('').replace(/\n$/, '')
}

// --- Making stored or pasted data safe ---

/** Coordinates beyond this are damage, not a big canvas. */
const FAR = 1e6
const ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

const num = (v: unknown, fallback: number, min: number, max: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback

const oneOf = <T extends string>(v: unknown, list: readonly T[], fallback: T): T =>
  list.includes(v as T) ? (v as T) : fallback

export const isCanvasColor = (v: unknown): v is CanvasColor =>
  typeof v === 'string' &&
  ((CANVAS_PALETTE as readonly string[]).includes(v) || /^#[0-9a-f]{6}$/i.test(v))

const color = (v: unknown, fallback: CanvasColor): CanvasColor => (isCanvasColor(v) ? v : fallback)

/** A font list goes into a style: no characters that could end the value. */
const font = (v: unknown): string =>
  typeof v === 'string' && v.length <= 200 && !/[;{}()<>\\]/.test(v) ? v : ''

const RICH_BLOCKS = new Set(['paragraph', 'bulletList', 'orderedList', 'listItem'])
const RICH_MARKS = new Set(['bold', 'italic', 'underline', 'strike'])

function richNodes(raw: unknown, depth: number): ProseMirrorNode[] {
  if (!Array.isArray(raw) || depth > 12) return []
  const out: ProseMirrorNode[] = []
  for (const n of raw) {
    if (!isRecord(n)) continue
    if (n.type === 'text') {
      if (typeof n.text !== 'string' || n.text === '') continue
      const marks = Array.isArray(n.marks)
        ? n.marks
            .filter((m): m is { type: string } => isRecord(m) && RICH_MARKS.has(m.type as string))
            .map((m) => ({ type: m.type }))
        : []
      out.push({ type: 'text', text: n.text, ...(marks.length > 0 ? { marks } : {}) })
    } else if (n.type === 'hardBreak') {
      out.push({ type: 'hardBreak' })
    } else if (RICH_BLOCKS.has(n.type as string)) {
      const type = n.type as string
      let content = richNodes(n.content, depth + 1)
      const inline = (c: ProseMirrorNode): boolean => c.type === 'text' || c.type === 'hardBreak'
      if (type === 'paragraph') content = content.filter(inline)
      else if (type === 'listItem') {
        content = content.filter((c) => !inline(c) && c.type !== 'listItem')
        if (content[0]?.type !== 'paragraph') content = [{ type: 'paragraph' }, ...content]
      } else {
        content = content.filter((c) => c.type === 'listItem')
        if (content.length === 0) continue
      }
      out.push(content.length > 0 ? { type, content } : { type })
    }
  }
  return out
}

export function sanitizeRich(raw: unknown): RichDoc {
  const content = isRecord(raw)
    ? richNodes(raw.content, 0).filter((n) => ['paragraph', 'bulletList', 'orderedList'].includes(n.type))
    : []
  return content.length > 0 ? { type: 'doc', content } : emptyRich()
}

const linkEnd = (raw: unknown): LinkEnd | null => {
  if (!isRecord(raw)) return null
  if (typeof raw.item === 'string') return ID_PATTERN.test(raw.item) ? { item: raw.item } : null
  if (typeof raw.x !== 'number' || typeof raw.y !== 'number') return null
  return { x: num(raw.x, 0, -FAR, FAR), y: num(raw.y, 0, -FAR, FAR) }
}

const POINTS_PATTERN = /^-?\d+,-?\d+,\d+(?:;-?\d+,-?\d+,\d+)*$/

function sanitizeItem(raw: unknown): CanvasItem | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !ID_PATTERN.test(raw.id)) return null
  const base: ItemBase = {
    id: raw.id,
    x: num(raw.x, 0, -FAR, FAR),
    y: num(raw.y, 0, -FAR, FAR),
    w: num(raw.w, 0, 0, FAR),
    h: num(raw.h, 0, 0, FAR),
    ...(typeof raw.group === 'string' && ID_PATTERN.test(raw.group) ? { group: raw.group } : {}),
    ...(raw.locked === true ? { locked: true } : {})
  }
  const look = (align: TextAlignment): TextLook => ({
    fontFamily: font(raw.fontFamily),
    fontSize: num(raw.fontSize, 16, 6, 400),
    color: color(raw.color, 'ink'),
    align: oneOf(raw.align, ['left', 'center', 'right'], align)
  })
  switch (raw.type) {
    case 'stroke':
      if (typeof raw.points !== 'string' || !POINTS_PATTERN.test(raw.points)) return null
      return {
        ...base,
        type: 'stroke',
        brush: oneOf(raw.brush, ['pen', 'pencil', 'marker'], 'pen'),
        points: raw.points,
        color: color(raw.color, 'ink'),
        size: num(raw.size, 4, 0.5, 200),
        opacity: num(raw.opacity, 1, 0.05, 1),
        smooth: num(raw.smooth, 0.5, 0, 1),
        simulate: raw.simulate !== false
      }
    case 'shape':
      return {
        ...base,
        ...look('center'),
        type: 'shape',
        shape: oneOf(raw.shape, ['rect', 'round', 'ellipse', 'diamond', 'triangle'], 'rect'),
        stroke: color(raw.stroke, 'ink'),
        fill: raw.fill == null ? null : color(raw.fill, 'gray'),
        size: num(raw.size, 2, 0, 100),
        dash: raw.dash === true,
        opacity: num(raw.opacity, 1, 0.05, 1),
        doc: sanitizeRich(raw.doc)
      }
    case 'text':
      return { ...base, ...look('left'), type: 'text', doc: sanitizeRich(raw.doc) }
    case 'note':
      return {
        ...base,
        ...look('left'),
        type: 'note',
        fill: color(raw.fill, 'yellow'),
        doc: sanitizeRich(raw.doc)
      }
    case 'card':
      if (typeof raw.cardId !== 'string' || !ID_PATTERN.test(raw.cardId)) return null
      return { ...base, type: 'card', cardId: raw.cardId }
    case 'chapter':
      if (typeof raw.docId !== 'string' || !ID_PATTERN.test(raw.docId)) return null
      return { ...base, type: 'chapter', docId: raw.docId }
    case 'image':
      if (typeof raw.src !== 'string' || !IMAGE_SRC_PATTERN.test(raw.src)) return null
      return { ...base, type: 'image', src: raw.src }
    case 'frame':
      return {
        ...base,
        type: 'frame',
        title: typeof raw.title === 'string' ? raw.title.slice(0, 300) : '',
        color: color(raw.color, 'gray')
      }
    case 'link': {
      const from = linkEnd(raw.from)
      const to = linkEnd(raw.to)
      if (!from || !to) return null
      return {
        ...base,
        x: 0,
        y: 0,
        w: 0,
        h: 0,
        type: 'link',
        from,
        to,
        label: typeof raw.label === 'string' ? raw.label.slice(0, 300) : '',
        color: color(raw.color, 'gray'),
        size: num(raw.size, 2, 0.5, 50),
        dash: raw.dash === true,
        arrows: oneOf(raw.arrows, ['none', 'end', 'both'], 'end'),
        curve: oneOf(raw.curve, ['curve', 'straight'], 'curve')
      }
    }
    default:
      return null
  }
}

/** Well-formed items only: unique ids, and arrows whose items are there. */
export function sanitizeItems(raw: unknown): CanvasItem[] {
  if (!Array.isArray(raw)) return []
  const ids = new Set<string>()
  const items: CanvasItem[] = []
  for (const r of raw.slice(0, MAX_CANVAS_ITEMS)) {
    const item = sanitizeItem(r)
    if (!item || ids.has(item.id)) continue
    ids.add(item.id)
    items.push(item)
  }
  return dropLooseLinks(items)
}

/** Arrows attached to an item that is gone (or to another arrow) go with it. */
export function dropLooseLinks(items: CanvasItem[]): CanvasItem[] {
  const anchors = new Set(items.filter((i) => i.type !== 'link').map((i) => i.id))
  const ok = (end: LinkEnd): boolean => !('item' in end) || anchors.has(end.item)
  const kept = items.filter((i) => i.type !== 'link' || (ok(i.from) && ok(i.to)))
  return kept.length === items.length ? items : kept
}
