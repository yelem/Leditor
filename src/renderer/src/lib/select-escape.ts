/**
 * Escape closes an open list and nothing else. The lists of selects are drawn
 * in the page (see styles/index.css), so the key also reaches the dialog or
 * menu they are in. Its default action, closing the list, is left alone.
 */
export function installSelectEscape(): void {
  // Not known to every browser the demo of the site is opened in.
  if (!CSS.supports('selector(select:open)')) return
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && document.querySelector('select:open')) e.stopImmediatePropagation()
    },
    true
  )
}
