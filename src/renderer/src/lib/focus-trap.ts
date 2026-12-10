/**
 * Tab and Shift+Tab stay inside the open dialog (the topmost element with
 * aria-modal="true"), going round from the last control to the first. Without
 * it Tab walked out of a dialog into the panels behind its backdrop, where
 * the focus was invisible and keys acted on things the user could not see.
 *
 * One listener for every dialog, installed once at startup.
 */
const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])'
].join(',')

function focusables(root: Element): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => {
    if (el.closest('[inert], [hidden]')) return false
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'
  })
}

/**
 * A dialog that opens takes the focus, unless it put it on one of its own
 * fields. Otherwise the focus stayed where it was — after a palette command,
 * in the text behind the backdrop, where the keys then typed.
 */
function focusNewDialogs(): void {
  new MutationObserver((records) => {
    // Typing changes the DOM on every key: look only when an element that
    // is (or holds) a dialog was added.
    const added = records.some((r) =>
      [...r.addedNodes].some(
        (n) => n instanceof Element && (n.matches('[aria-modal="true"]') || n.querySelector('[aria-modal="true"]'))
      )
    )
    if (!added) return
    const dialogs = document.querySelectorAll<HTMLElement>('[aria-modal="true"]')
    const dialog = dialogs[dialogs.length - 1]
    if (!dialog || dialog.contains(document.activeElement)) return
    // After the dialog's own effects (an autofocused field) have run.
    requestAnimationFrame(() => {
      if (!dialog.isConnected || dialog.contains(document.activeElement)) return
      if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1')
      dialog.focus({ preventScroll: true })
    })
  }).observe(document.body, { childList: true, subtree: true })
}

export function installFocusTrap(): void {
  focusNewDialogs()
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return
      const dialogs = document.querySelectorAll('[aria-modal="true"]')
      const dialog = dialogs[dialogs.length - 1]
      if (!dialog) return
      const list = focusables(dialog)
      if (list.length === 0) {
        e.preventDefault()
        return
      }
      const first = list[0]
      const last = list[list.length - 1]
      const active = document.activeElement
      const inside = active instanceof HTMLElement && dialog.contains(active)
      if (!inside) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      } else if (e.shiftKey && active === first) {
        e.preventDefault()
        last.focus()
      }
    },
    true
  )
}
