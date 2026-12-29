/**
 * Keys pressed while a word is being composed (Japanese, Chinese, Korean input,
 * accents) belong to the input method: Enter there takes the word, it does not
 * send the message or close the field. The text editor handles them itself.
 */
export function installImeGuard(): void {
  window.addEventListener(
    'keydown',
    (e) => {
      if (!e.isComposing && e.keyCode !== 229) return
      if (e.target instanceof Element && e.target.closest('.ProseMirror')) return
      e.stopPropagation()
    },
    true
  )
}
