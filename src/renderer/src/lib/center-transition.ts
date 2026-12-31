import { flushSync } from 'react-dom'

/** What the new view has once it can be shown. */
const READY = {
  canvas: '.canvas__stage[data-ready]',
  text: '.editor__scroll[data-ready]'
} as const

const MAX_WAIT = 600
let current: ViewTransition | null = null

/** Not by frames: the page is not drawn while a transition is prepared. */
async function shown(selector: string): Promise<void> {
  const until = performance.now() + MAX_WAIT
  while (!document.querySelector(selector) && performance.now() < until) {
    await new Promise((r) => setTimeout(r, 8))
  }
}

/**
 * Go from the text to the canvas or back. The old picture stays until the new
 * view has read its file, and only then gives way to it: no empty page, no
 * jump of the scrollbar. See layout.css for the movement.
 */
export function turnTo(side: keyof typeof READY, apply: () => void): void {
  // Older browsers, where the demo of the site runs, cannot do it.
  if (!document.startViewTransition || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    apply()
    return
  }
  const root = document.documentElement
  root.dataset.turn = side
  const turn = document.startViewTransition(async () => {
    flushSync(apply)
    await shown(READY[side])
  })
  // Rejected when another one takes its place; the change itself is made.
  turn.ready.catch(() => undefined)
  void turn.finished.finally(() => {
    if (current === turn) delete root.dataset.turn
  })
  current = turn
}
