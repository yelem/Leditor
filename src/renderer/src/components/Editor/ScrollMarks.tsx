import { useEffect, useRef, useState } from 'react'

/** With more places than this only some are measured: the marks run together anyway. */
const MAX_MEASURED = 1500
/** Height of a mark; marks closer than this are one. */
const STEP = 3

interface ScrollMarksProps {
  scrollRef: React.RefObject<HTMLElement>
  count: number
  /** Number of the current one, from 0. */
  current: number
  /** Top of the n-th place on the screen. */
  topOf: (n: number) => number | null
  /** Changes when other places are found. */
  places: unknown
}

/** Found places beside the scrollbar, along the whole height of the text. */
export function ScrollMarks({ scrollRef, count, current, topOf, places }: ScrollMarksProps): JSX.Element | null {
  const [marks, setMarks] = useState<{ box: { top: number; height: number; right: number }; tops: number[]; at: number | null } | null>(null)
  const live = useRef({ count, current, topOf })
  live.current = { count, current, topOf }
  const redraw = useRef<() => void>(() => undefined)

  useEffect(() => {
    const scroll = scrollRef.current
    if (!scroll) return
    let raf = 0
    const measure = (): void => {
      raf = 0
      const now = live.current
      if (now.count === 0 || scroll.scrollHeight <= scroll.clientHeight + 1) return setMarks(null)
      const shift = scroll.scrollTop - scroll.getBoundingClientRect().top
      const scale = scroll.clientHeight / scroll.scrollHeight
      const place = (n: number): number | null => {
        const top = now.topOf(n)
        return top === null ? null : Math.min(scroll.clientHeight - STEP, Math.round((top + shift) * scale))
      }
      const tops = new Set<number>()
      for (let n = 0; n < now.count; n += Math.ceil(now.count / MAX_MEASURED)) {
        const y = place(n)
        if (y !== null) tops.add(Math.floor(y / STEP) * STEP)
      }
      const parent = scroll.offsetParent
      const right = (parent?.clientWidth ?? 0) - scroll.offsetLeft - scroll.offsetWidth
      setMarks({ box: { top: scroll.offsetTop, height: scroll.clientHeight, right }, tops: [...tops], at: place(now.current) })
    }
    const ask = (): void => {
      if (!raf) raf = requestAnimationFrame(measure)
    }
    redraw.current = ask
    const resized = new ResizeObserver(ask)
    resized.observe(scroll)
    if (scroll.firstElementChild) resized.observe(scroll.firstElementChild)
    return () => {
      cancelAnimationFrame(raf)
      resized.disconnect()
    }
  }, [scrollRef])
  useEffect(() => redraw.current(), [places, current])

  if (!marks) return null
  return (
    <div className="scroll-marks" style={marks.box} aria-hidden="true">
      {marks.tops.map((top) => (
        <i key={top} style={{ top }} />
      ))}
      {marks.at !== null && <i className="is-current" style={{ top: marks.at }} />}
    </div>
  )
}
