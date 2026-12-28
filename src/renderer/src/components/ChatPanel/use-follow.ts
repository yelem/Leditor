import { useCallback, useEffect, useRef, type RefObject } from 'react'

/** Closer to the end than this is at the end, px. */
const NEAR = 24

/**
 * Keeps the end of a conversation in view while it grows: gliding, not by
 * leaps. Scrolled up by the reader, it stays where it is, until they come back
 * to the end.
 */
export function useFollow(ref: RefObject<HTMLElement>): {
  /** Go after the end, unless the reader has left it. */
  follow: () => void
  /** To the end whatever is on screen; `at once` without gliding. */
  toEnd: (atOnce: boolean) => void
} {
  const following = useRef(true)
  const lastTop = useRef(0)
  const frame = useRef(0)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onScroll = (): void => {
      const rest = el.scrollHeight - el.clientHeight - el.scrollTop
      if (rest <= NEAR) following.current = true
      // Upwards is the reader: this only ever goes down.
      else if (el.scrollTop < lastTop.current - 1) following.current = false
      lastTop.current = el.scrollTop
    }
    // Before the scroll itself: a glide under way must not win over the wheel.
    const onWheel = (e: WheelEvent): void => {
      if (e.deltaY < 0 && !e.ctrlKey && el.scrollHeight > el.clientHeight) following.current = false
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('wheel', onWheel, { passive: true })
    return () => {
      cancelAnimationFrame(frame.current)
      frame.current = 0
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('wheel', onWheel)
    }
  }, [ref])

  const follow = useCallback(() => {
    if (!following.current || frame.current) return
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    const step = (): void => {
      frame.current = 0
      const el = ref.current
      if (!el || !following.current) return
      const rest = el.scrollHeight - el.clientHeight - el.scrollTop
      if (rest < 1) return
      el.scrollTop += calm ? rest : Math.max(1, rest * 0.18)
      frame.current = requestAnimationFrame(step)
    }
    frame.current = requestAnimationFrame(step)
  }, [ref])

  const toEnd = useCallback(
    (atOnce: boolean) => {
      following.current = true
      const el = ref.current
      if (atOnce && el) el.scrollTop = el.scrollHeight
      else follow()
    },
    [ref, follow]
  )

  return { follow, toEnd }
}
