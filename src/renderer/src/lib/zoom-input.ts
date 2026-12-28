/** Zoom by the wheel and the keys, the same for the text, the pages and the side panels. */

/** Wheel travel (px) of one step: a mouse notch is more, a touchpad adds up. */
const WHEEL_STEP = 40

/** Ctrl and the wheel over an element: `step` is 1 to enlarge, -1 to reduce. */
export function onZoomWheel(el: HTMLElement, zoom: (step: 1 | -1, e: WheelEvent) => void): () => void {
  let travel = 0
  const onWheel = (e: WheelEvent): void => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    if (Math.sign(e.deltaY) !== Math.sign(travel)) travel = 0
    travel += e.deltaY
    if (Math.abs(travel) < WHEEL_STEP) return
    const step = travel < 0 ? 1 : -1
    travel = 0
    zoom(step, e)
  }
  // Not passive: the page itself must not take the wheel.
  el.addEventListener('wheel', onWheel, { passive: false })
  return () => el.removeEventListener('wheel', onWheel)
}

type KeyPress = Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'code'>

/** Ctrl with plus or minus (a step), or zero ('reset'); null for other keys. */
export function zoomKey(e: KeyPress): 1 | -1 | 'reset' | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null
  if (e.code === 'Equal' || e.code === 'NumpadAdd') return 1
  if (e.code === 'Minus' || e.code === 'NumpadSubtract') return -1
  return !e.shiftKey && (e.code === 'Digit0' || e.code === 'Numpad0') ? 'reset' : null
}
