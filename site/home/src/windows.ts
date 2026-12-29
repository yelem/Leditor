/** Windows of the desk: moved by the bar, sized by the corner, closed, full size. */

let top = 1

export function frontWindow(win: HTMLElement): void {
  win.hidden = false
  win.style.zIndex = String(++top)
}

/** Follow a drag from `handle`; the frame inside must not swallow the pointer. */
function onDrag(handle: HTMLElement, start: () => ((dx: number, dy: number) => void) | null): void {
  handle.addEventListener('pointerdown', (down) => {
    if (down.button !== 0 || (down.target as Element).closest('button')) return
    const move = start()
    if (!move) return
    handle.setPointerCapture(down.pointerId)
    document.body.classList.add('is-dragging')
    const follow = (e: PointerEvent): void => move(e.clientX - down.clientX, e.clientY - down.clientY)
    const end = (): void => {
      document.body.classList.remove('is-dragging')
      handle.removeEventListener('pointermove', follow)
      handle.removeEventListener('pointerup', end)
      handle.removeEventListener('pointercancel', end)
    }
    handle.addEventListener('pointermove', follow)
    handle.addEventListener('pointerup', end)
    handle.addEventListener('pointercancel', end)
  })
}

const clamp = (v: number, min: number, max: number): number => Math.min(Math.max(v, min), Math.max(min, max))
const fixed = (win: HTMLElement): boolean =>
  win.classList.contains('is-full') || getComputedStyle(win).position === 'static'

/** Turn the place given by the style sheet into numbers that can be changed. */
function pin(win: HTMLElement): DOMRect {
  const box = win.getBoundingClientRect()
  Object.assign(win.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, translate: 'none' })
  return box
}

export function setUpWindow(win: HTMLElement): void {
  const bar = win.querySelector('.win__bar') as HTMLElement
  const grip = win.querySelector<HTMLElement>('[data-grip]')
  win.addEventListener('pointerdown', () => frontWindow(win))
  win.querySelector('[data-close]')?.addEventListener('click', () => (win.hidden = true))
  const full = (): unknown => win.classList.toggle('is-full')
  if (win.querySelector('[data-max]')) {
    win.querySelector('[data-max]')?.addEventListener('click', full)
    bar.addEventListener('dblclick', (e) => !(e.target as Element).closest('button') && full())
  }
  onDrag(bar, () => {
    if (fixed(win)) return null
    const box = pin(win)
    return (dx, dy) => {
      // A piece of the bar always stays within reach.
      win.style.left = `${clamp(box.left + dx, 120 - box.width, innerWidth - 120)}px`
      win.style.top = `${clamp(box.top + dy, 0, innerHeight - 60)}px`
    }
  })
  if (grip) {
    onDrag(grip, () => {
      if (fixed(win)) return null
      const box = pin(win)
      return (dx, dy) => {
        win.style.width = `${clamp(box.width + dx, 720, innerWidth - box.left)}px`
        win.style.height = `${clamp(box.height + dy, 420, innerHeight - box.top)}px`
      }
    })
  }
}
