import type { Point, Rect } from '@shared/canvas-geometry'

/** Where the canvas is looked at: screen = world * z + (x, y). */
export interface View {
  x: number
  y: number
  z: number
}

export const MIN_ZOOM = 0.1
export const MAX_ZOOM = 4

export const toWorld = (v: View, p: Point): Point => ({ x: (p.x - v.x) / v.z, y: (p.y - v.y) / v.z })

export const toScreen = (v: View, r: Rect): Rect => ({
  x: r.x * v.z + v.x,
  y: r.y * v.z + v.y,
  w: r.w * v.z,
  h: r.h * v.z
})

/** Zoom keeping the point under the pointer in place. */
export function zoomAt(v: View, at: Point, z: number): View {
  const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))
  const p = toWorld(v, at)
  return { x: at.x - p.x * next, y: at.y - p.y * next, z: next }
}

/** Show a rectangle whole, in the middle of a stage of the given size. */
export function fitRect(r: Rect, stage: { w: number; h: number }, maxZoom = 1): View {
  const margin = 60
  const z = Math.min(
    maxZoom,
    Math.max(
      MIN_ZOOM,
      Math.min((stage.w - margin * 2) / Math.max(1, r.w), (stage.h - margin * 2) / Math.max(1, r.h))
    )
  )
  return { x: stage.w / 2 - (r.x + r.w / 2) * z, y: stage.h / 2 - (r.y + r.h / 2) * z, z }
}

const key = (projectPath: string, id: string): string => `book-editor.canvasView:${projectPath}\n${id}`

export function loadView(projectPath: string, id: string): View | null {
  try {
    const v = JSON.parse(localStorage.getItem(key(projectPath, id)) ?? 'null') as View | null
    if (!v || ![v.x, v.y, v.z].every(Number.isFinite)) return null
    return { x: v.x, y: v.y, z: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.z)) }
  } catch {
    return null
  }
}

export function saveView(projectPath: string, id: string, v: View): void {
  try {
    localStorage.setItem(key(projectPath, id), JSON.stringify(v))
  } catch {
    /* storage unavailable — the canvas opens fitted next time */
  }
}
