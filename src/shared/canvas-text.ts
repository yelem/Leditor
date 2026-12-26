import type { CanvasItem, LinkEnd } from './canvas-types'
import { richText } from './canvas-types'
import { contains } from './canvas-geometry'

/** What the assistant reads of an open canvas is kept within this. */
export const MAX_CANVAS_CHARS = 30000

/** The words of an item: what it says, or what it stands for. */
function itemText(item: CanvasItem, nameOf: (id: string) => string | null): string {
  switch (item.type) {
    case 'card':
      return nameOf(item.cardId) ?? ''
    case 'chapter':
      return nameOf(item.docId) ?? ''
    case 'frame':
      return item.title
    default:
      return 'doc' in item ? richText(item.doc).trim() : ''
  }
}

/**
 * A canvas in words: its texts, what stands in which frame, and who the arrows
 * join. `nameOf` gives the name of a card or a chapter by id. Drawings have no
 * words and are only counted, so that the model does not guess at them.
 */
export function canvasToText(items: CanvasItem[], nameOf: (id: string) => string | null): string {
  const text = new Map(items.map((i) => [i.id, itemText(i, nameOf)]))
  const frames = items.filter((i) => i.type === 'frame')
  const lines: string[] = []
  const line = (i: CanvasItem): string | null => {
    const words = text.get(i.id)
    if (!words || i.type === 'frame' || i.type === 'link') return null
    const what = i.type === 'card' ? 'card' : i.type === 'chapter' ? 'chapter' : 'text'
    return `- ${what}: ${words.replace(/\n+/g, ' / ')}`
  }
  const framed = new Set<string>()
  for (const f of frames) {
    const inside = items.filter((i) => i.type !== 'link' && i.type !== 'frame' && !framed.has(i.id) && contains(f, i))
    inside.forEach((i) => framed.add(i.id))
    const own = inside.map(line).filter((l): l is string => l !== null)
    if (own.length > 0) lines.push(`Group “${text.get(f.id) || 'untitled'}”:`, ...own)
  }
  const loose = items.filter((i) => !framed.has(i.id)).map(line).filter((l): l is string => l !== null)
  if (loose.length > 0) lines.push(...(lines.length > 0 ? ['Outside groups:'] : []), ...loose)

  const end = (e: LinkEnd): string => ('item' in e ? (text.get(e.item) ?? '').split('\n')[0].slice(0, 120) : '')
  const links = items.flatMap((i) => {
    if (i.type !== 'link') return []
    const [a, b] = [end(i.from), end(i.to)]
    if (!a || !b) return []
    const arrow = i.arrows === 'end' ? '->' : i.arrows === 'both' ? '<->' : '-'
    return [`- ${a} ${arrow} ${b}${i.label ? `: ${i.label}` : ''}`]
  })
  if (links.length > 0) lines.push('Links:', ...links)
  const drawn = items.filter((i) => i.type === 'stroke' || i.type === 'image').length
  if (drawn > 0) lines.push(`(There are also drawings or pictures here, ${drawn}; you do not see them.)`)
  const out = lines.join('\n')
  return out.length > MAX_CANVAS_CHARS ? `${out.slice(0, MAX_CANVAS_CHARS)}…\n(The canvas is cut here.)` : out
}
