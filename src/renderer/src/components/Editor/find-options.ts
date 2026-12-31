import { useEffect, useRef } from 'react'
import { IS_MAC, type Shortcut } from '@renderer/components/Palette/commands'

export interface FindOptions {
  caseSensitive: boolean
  wholeWord: boolean
}

/** The last search, offered again when the bar is opened anew. */
export const lastFind: FindOptions & { query: string; replacement: string; replacing: boolean } = {
  query: '',
  replacement: '',
  caseSensitive: false,
  wholeWord: false,
  replacing: false
}

/** What the bar is asked for; a new `n` asks again. */
export interface FindCall {
  n: number
  /** With the row for replacing. */
  replace?: boolean
  /** Go on to the next match, or back. */
  step?: 1 | -1
}

/** Ctrl+H; on a Mac that hides the program. */
export const REPLACE_KEYS: Shortcut = IS_MAC ? { code: 'KeyF', alt: true } : { code: 'KeyH' }

/** A longer selection is a passage, not something to look for. */
const MAX_SELECTED = 200

/** Selected text as a query; empty when it is none. */
export const asQuery = (text: string): string =>
  text.trim() && text.length <= MAX_SELECTED && !/[\n\ufffc]/.test(text) ? text : ''

interface FindKeys {
  active: boolean
  open: boolean
  onCall: (call: Omit<FindCall, 'n'>) => void
  onClose: () => void
  /** The text that is searched: Escape closes the bar from there too. */
  text: () => Element | null | undefined
}

/** Ctrl+F, Ctrl+H, F3 and Escape, the same in a chapter and in the combined view. */
export function useFindKeys(options: FindKeys): void {
  const live = useRef(options)
  live.current = options
  const { active, open } = options
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented) return
      const { onCall } = live.current
      const primary = e.ctrlKey || e.metaKey
      // e.code (physical key), not e.key — independent of keyboard layout.
      if (primary && !e.shiftKey && e.code === REPLACE_KEYS.code && e.altKey === Boolean(REPLACE_KEYS.alt)) {
        e.preventDefault()
        onCall({ replace: true })
      } else if (primary && !e.shiftKey && !e.altKey && e.code === 'KeyF') {
        e.preventDefault()
        onCall({})
      } else if ((e.key === 'F3' && !primary && !e.altKey) || (IS_MAC && e.metaKey && !e.altKey && e.code === 'KeyG')) {
        e.preventDefault()
        onCall({ step: e.shiftKey ? -1 : 1 })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active])
  useEffect(() => {
    if (!active || !open) return
    // Before the others: the same press would also leave the focus mode.
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.isComposing) return
      const at = document.activeElement
      const ours = !at || at === document.body || at.closest('.find') || live.current.text()?.contains(at)
      if (!ours || document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return
      e.preventDefault()
      e.stopImmediatePropagation()
      live.current.onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [active, open])
}
