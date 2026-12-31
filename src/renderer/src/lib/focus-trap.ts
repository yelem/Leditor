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

const LAYER = '[aria-modal="true"], [role="menu"]'
/** The last thing pressed was a key, not the mouse. */
let byKey = false
export const pressedKey = (): boolean => byKey
const topLayer = (): Element | null => [...document.querySelectorAll(LAYER)].pop() ?? null

/**
 * A closed dialog or menu gives the focus back to what had it before: the text
 * goes on where it was. Unless something has taken it by then, or the menu was
 * used with the mouse.
 */
function returnFocus(): void {
  /** What was last in focus in each layer; null: outside of all. */
  const lastIn = new Map<Element | null, HTMLElement>()
  document.addEventListener('focusin', (e) => {
    if (e.target instanceof HTMLElement) lastIn.set(e.target.closest(LAYER), e.target)
  })
  new MutationObserver((records) => {
    const which = byKey ? LAYER : '[aria-modal="true"]'
    const removed = records.some((r) =>
      [...r.removedNodes].some((n) => n instanceof Element && (n.matches(which) || n.querySelector(which)))
    )
    if (!removed) return
    for (const layer of lastIn.keys()) if (layer && !layer.isConnected) lastIn.delete(layer)
    requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body) return
      const last = lastIn.get(topLayer())
      if (last?.isConnected && !last.closest('[inert]')) last.focus({ preventScroll: true })
    })
  }).observe(document.body, { childList: true, subtree: true })
}

const itemsOf = (menu: Element): HTMLElement[] =>
  [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])')].filter((i) => i.closest('[role="menu"]') === menu)

/**
 * Menus by the keyboard: the arrows go over the items, Enter chooses, Tab
 * closes. One opened by a key has its first item chosen at once; one opened
 * with the mouse leaves the focus in the text until an arrow is pressed.
 */
function menuKeys(): void {
  window.addEventListener('pointerdown', () => void (byKey = false), true)
  window.addEventListener('keydown', () => void (byKey = true), true)
  new MutationObserver((records) => {
    if (!byKey) return
    for (const r of records) {
      for (const n of r.addedNodes) {
        const menu = n instanceof Element && (n.matches('[role="menu"]') ? n : n.querySelector('[role="menu"]'))
        if (menu && !menu.contains(document.activeElement)) itemsOf(menu)[0]?.focus()
      }
    }
  }).observe(document.body, { childList: true, subtree: true })
  // Into a menu that has no focus yet; before the text or the tree take the arrow.
  document.addEventListener(
    'keydown',
    (e) => {
      const menu = topLayer()
      if (!menu?.matches('[role="menu"]') || menu.contains(document.activeElement)) return
      const items = itemsOf(menu)
      const to = e.key === 'ArrowDown' ? items[0] : e.key === 'ArrowUp' ? items[items.length - 1] : null
      if (!to) return
      e.preventDefault()
      e.stopPropagation()
      to.focus()
    },
    true
  )
  document.addEventListener('keydown', (e) => {
    const item = document.activeElement
    const menu = item?.closest('[role="menu"]')
    if (!(item instanceof HTMLElement) || !menu || e.defaultPrevented) return
    const items = itemsOf(menu)
    const at = items.indexOf(item)
    const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[e.key]
    if (to !== undefined) items[(to + items.length) % items.length]?.focus()
    else if (e.key === 'Tab') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    // A button is pressed by the browser itself.
    else if ((e.key === 'Enter' || e.key === ' ') && at >= 0 && item.tagName !== 'BUTTON') item.click()
    else return
    e.preventDefault()
  })
}

export function installFocusTrap(): void {
  focusNewDialogs()
  returnFocus()
  menuKeys()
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
