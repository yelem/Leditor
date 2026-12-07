import { useEffect } from 'react'

/**
 * The window frame (system title-bar buttons) is drawn by the OS, so a modal
 * backdrop cannot darken it. Each open modal registers its backdrop opacity
 * here, and main recolors the frame to match.
 */
type FrameTheme = 'light' | 'dark'

let theme: FrameTheme | null = null
const dims = new Set<{ alpha: number }>()

function send(): void {
  if (!theme) return
  // Stacked backdrops (a dialog over a dialog) darken together.
  const alpha = 1 - Array.from(dims).reduce((rest, d) => rest * (1 - d.alpha), 1)
  void window.api.app.setTheme(theme, alpha).catch(() => undefined)
}

/** The theme the frame follows (set once the saved settings are loaded). */
export function setFrameTheme(next: FrameTheme): void {
  theme = next
  send()
}

/** While `active`, darken the frame like a backdrop of this opacity. */
export function useFrameDim(active: boolean, alpha = 0.42): void {
  useEffect(() => {
    if (!active) return
    const entry = { alpha }
    dims.add(entry)
    send()
    return () => {
      dims.delete(entry)
      send()
    }
  }, [active, alpha])
}
