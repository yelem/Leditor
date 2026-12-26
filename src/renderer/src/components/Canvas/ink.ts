import { getStroke } from 'perfect-freehand'
import type { Brush, CanvasColor, StrokeItem } from '@shared/canvas-types'
import { type InkPoint, strokePoints } from '@shared/canvas-geometry'

/** CSS value of a canvas color; palette ones follow the theme. */
export const inkColor = (color: CanvasColor): string =>
  color.startsWith('#') ? color : `var(--cv-${color})`

/** The same color as a background text can be read on. */
export const tint = (color: CanvasColor, share = 24): string =>
  `color-mix(in srgb, ${inkColor(color)} ${share}%, var(--page-bg))`

export interface InkLook {
  brush: Brush
  size: number
  smooth: number
  simulate: boolean
}

/** How much the pressure (or speed) changes the width of each brush. */
const THINNING: Record<Brush, number> = { pen: 0.65, pencil: 0.3, marker: 0 }

const f = (n: number): string => n.toFixed(2)

/** Outline of a stroke as an SVG path. */
export function inkPath(points: InkPoint[], look: InkLook): string {
  const outline = getStroke(points, {
    size: look.size,
    thinning: THINNING[look.brush],
    smoothing: 0.5,
    streamline: look.smooth * 0.75,
    simulatePressure: look.simulate && look.brush !== 'marker',
    last: true
  })
  if (outline.length < 3) return ''
  let d = `M${f(outline[0][0])},${f(outline[0][1])}Q`
  for (let i = 0; i < outline.length; i++) {
    const [x, y] = outline[i]
    const [nx, ny] = outline[(i + 1) % outline.length]
    d += `${f(x)},${f(y)} ${f((x + nx) / 2)},${f((y + ny) / 2)} `
  }
  return `${d}Z`
}

const paths = new WeakMap<InkPoint[], { key: string; path: string }>()

/** Path of a stored stroke, relative to its corner. */
export function strokePath(item: StrokeItem): string {
  // Moved strokes share their points: the outline is not computed again.
  const points = strokePoints(item)
  const key = `${item.brush} ${item.size} ${item.smooth} ${item.simulate}`
  const hit = paths.get(points)
  if (hit?.key === key) return hit.path
  const path = inkPath(points, item)
  paths.set(points, { key, path })
  return path
}
