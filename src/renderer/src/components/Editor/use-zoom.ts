import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import type { Editor } from '@tiptap/react'
import { setPagination } from './pagination'

const MIN_ZOOM = 0.5
const MAX_ZOOM = 3
const STEP = 0.1
/** Wheel travel (px) of one step: a mouse notch is more, a touchpad adds up. */
const WHEEL_STEP = 40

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
    let travel = 0
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      if (Math.sign(e.deltaY) !== Math.sign(travel)) travel = 0
      travel += e.deltaY
      if (Math.abs(travel) < WHEEL_STEP) return
      const step = travel < 0 ? STEP : -STEP
      travel = 0
      change(target.current + step, { x: e.clientX, y: e.clientY })
    }
    // Not passive: the page itself must not take the wheel.
    scroll.addEventListener('wheel', onWheel, { passive: false })
    return () => scroll.removeEventListener('wheel', onWheel)
  }, [scrollRef, change])

  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.altKey) return
      const step =
        e.code === 'Equal' || e.code === 'NumpadAdd'
          ? STEP
          : e.code === 'Minus' || e.code === 'NumpadSubtract'
            ? -STEP
            : null
      const reset = !e.shiftKey && (e.code === 'Digit0' || e.code === 'Numpad0')
      if (step === null && !reset) return
      e.preventDefault()
      change(step === null ? 1 : target.current + step)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, change])

  return { to: change }
}
