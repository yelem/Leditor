import type { CanvasItem } from '@shared/canvas-types'
import { workOf } from '@shared/card-types'
import { linkShapes, itemBounds, union } from '@shared/canvas-geometry'
import type { TreeNode } from '@shared/project-types'
import { flushAll } from '@renderer/lib/flush-registry'
import { canvasesWithPath } from '@renderer/lib/tree'
import { addToCanvas } from '@renderer/components/Canvas/canvas-store'

/** What goes on a canvas: a card or a chapter. */
export type Placed = { type: 'card'; cardId: string } | { type: 'chapter'; docId: string }

const SIZE = { card: { w: 240, h: 140 }, chapter: { w: 240, h: 120 } } as const
const GAP = 40

/** Items for a list of things, in rows below what is on the canvas already. */
export function placeBelow(items: CanvasItem[], things: Placed[]): CanvasItem[] {
  const links = linkShapes(items)
  const box = union(items.map((i) => itemBounds(i, links)))
  const x0 = box ? box.x : 0
  const y0 = box ? box.y + box.h + GAP * 2 : 0
  const columns = Math.min(6, Math.max(1, Math.ceil(Math.sqrt(things.length))))
  return things.map((thing, i) => ({
    id: crypto.randomUUID(),
    ...thing,
    ...SIZE[thing.type],
    x: Math.round(x0 + (i % columns) * (SIZE.card.w + GAP)),
    y: Math.round(y0 + Math.floor(i / columns) * (SIZE.card.h + GAP))
  }))
}

const targetOf = (p: Placed): string => (p.type === 'card' ? p.cardId : p.docId)

/**
 * Where a thing is on the canvases; when nowhere, it is put on one: the first
 * canvas of its book, or the first of the project. Null — there is no canvas.
 */
export async function findOrPlace(
  path: string,
  tree: TreeNode[],
  thing: Placed,
  workId: string,
  /** The open canvas: there, whatever other canvases have. */
  openId: string | null = null
): Promise<{ canvasId: string; itemId: string } | null> {
  await flushAll()
  const places = await window.api.canvas.find(path, targetOf(thing))
  const own = openId ? places.find((p) => p.canvasId === openId) : places.find((p) => workOf(tree, p.canvasId) === workId) ?? places[0]
  if (own) return own
  const canvases = canvasesWithPath(tree)
  const canvas = canvases.find((c) => c.id === openId) ?? canvases.find((c) => workOf(tree, c.id) === workId) ?? canvases[0]
  if (!canvas) return null
  let itemId = ''
  await addToCanvas(path, canvas.id, (items) => {
    const made = placeBelow(items, [thing])
    itemId = made[0].id
    return made
  })
  return { canvasId: canvas.id, itemId }
}
