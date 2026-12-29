import { useEffect, type RefObject } from 'react'

/** How near an edge (px) a drag begins to scroll the list. */
const ZONE = 48
/** Rested there this long first: a drag that only passes by scrolls nothing. */
const DELAY = 150
/** Fastest, at the edge and past it, px a second. */
const SPEED = 1100
/** Not heard of for so long: the drag has left the window. */
const SILENCE = 500

/**
 * While something is dragged, scrolls a list whose top or bottom edge the
 * pointer is near, or has gone past: the nearer, the faster.
 */
export function useDragScroll(ref: RefObject<HTMLElement>, active: boolean): void {
  useEffect(() => {
    if (!active) return
    let pointer: { x: number; y: number; at: number } | null = null
    let frame = 0
    let last = 0
    let since = 0

    const step = (now: number): void => {
      frame = requestAnimationFrame(step)
      const passed = Math.min(50, now - last)
      last = now
      const el = ref.current
      if (!el || !pointer || performance.now() - pointer.at > SILENCE) {
        since = 0
        return
      }
      const r = el.getBoundingClientRect()
      const zone = Math.min(ZONE, r.height / 4)
      const up = r.top + zone - pointer.y
      const down = pointer.y - (r.bottom - zone)
      const deep = Math.min(1, Math.max(up, down) / zone)
      if (deep <= 0 || pointer.x < r.left || pointer.x > r.right) {
        since = 0
        return
      }
      since ||= now
      if (now - since < DELAY) return
      // At least a pixel: less is rounded away.
      const by = Math.max(1, (deep * deep * SPEED * passed) / 1000)
      el.scrollTop += up > down ? -by : by
    }
    // Told again and again, also while the pointer rests.
    const onOver = (e: DragEvent): void => {
      pointer = { x: e.clientX, y: e.clientY, at: performance.now() }
    }
    window.addEventListener('dragover', onOver, true)
    frame = requestAnimationFrame(step)
    return () => {
      window.removeEventListener('dragover', onOver, true)
      cancelAnimationFrame(frame)
    }
  }, [ref, active])
}
