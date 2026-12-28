import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import type { Editor } from '@tiptap/react'
import { onZoomWheel, zoomKey } from '@renderer/lib/zoom-input'
import { setPagination } from './pagination'

const MIN_ZOOM = 0.5
const MAX_ZOOM = 3
export const ZOOM_STEP = 0.1

export const clampZoom = (z: number): number =>
  Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)) * 100) / 100

interface ZoomOptions {
  editor: Editor | null
  scrollRef: RefObject<HTMLDivElement>
  zoom: number
  onZoom: (zoom: number) => void
  /** Takes the keys: Ctrl with plus, minus and zero. */
  active: boolean
  /** The page view is on: the pages are counted anew. */
  pages: boolean
}

/**
 * Zoom of one chapter's text: Ctrl and the wheel over it, or the keys. The line
 * under the pointer (in the middle, for the keys) stays where it is.
 */
export function useZoom({ editor, scrollRef, zoom, onZoom, active, pages }: ZoomOptions): {
  to: (zoom: number) => void
} {
  const live = useRef({ zoom, onZoom, pages })
  live.current = { zoom, onZoom, pages }
  const target = useRef(zoom)
  target.current = zoom
  const held = useRef<{ pos: number; top: number } | null>(null)

  const change = useCallback(
    (next: number, at?: { x: number; y: number }) => {
      const scroll = scrollRef.current
      if (!editor || !scroll) return
      const value = clampZoom(next)
      if (value === target.current) return
      if (!held.current) {
        const area = scroll.getBoundingClientRect()
        const text = editor.view.dom.getBoundingClientRect()
        const y = Math.min(Math.max(at?.y ?? (area.top + area.bottom) / 2, text.top + 1), text.bottom - 1)
        const x = Math.min(Math.max(at?.x ?? text.left, text.left + 1), text.right - 1)
        const hit = editor.view.posAtCoords({ left: x, top: y })
        held.current = hit && { pos: hit.pos, top: editor.view.coordsAtPos(hit.pos).top }
      }
      target.current = value
      live.current.onZoom(value)
    },
    [editor, scrollRef]
  )

  // The new size is laid out: bring the line back under the pointer.
  const shown = useRef(zoom)
  useLayoutEffect(() => {
    if (shown.current === zoom) return
    shown.current = zoom
    const scroll = scrollRef.current
    if (!editor || editor.isDestroyed || !scroll) return
    if (live.current.pages) setPagination(editor.view, true)
    const line = held.current
    held.current = null
    if (line && line.pos <= editor.state.doc.content.size) {
      scroll.scrollTop += editor.view.coordsAtPos(line.pos).top - line.top
    }
  }, [editor, scrollRef, zoom])

  useEffect(() => {
    const scroll = scrollRef.current
    if (!scroll) return
    return onZoomWheel(scroll, (step, e) => change(target.current + step * ZOOM_STEP, { x: e.clientX, y: e.clientY }))
  }, [scrollRef, change])

  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      const step = e.defaultPrevented ? null : zoomKey(e)
      if (step === null) return
      e.preventDefault()
      change(step === 'reset' ? 1 : target.current + step * ZOOM_STEP)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, change])

  return { to: change }
}
