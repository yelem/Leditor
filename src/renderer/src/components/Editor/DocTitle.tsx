import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { useProject } from '@renderer/store'
import { registerFlusher } from '@renderer/lib/flush-registry'
import { useT } from '@renderer/lib/i18n'

interface DocTitleProps {
  id: string
  title: string
  /** Enter: on to the text. */
  onLeave: () => void
}

/**
 * The chapter's name over its text, changed in place. An editable field of its
 * own, not a part of the text: selecting all of the text does not reach it.
 * Mounted anew for each chapter (key), so that an edit never goes to another one.
 */
export function DocTitle({ id, title, onLeave }: DocTitleProps): JSX.Element {
  const t = useT()
  const { renameTreeNode } = useProject()
  const ref = useRef<HTMLHeadingElement>(null)
  const saved = useRef(title)
  saved.current = title

  const show = useCallback((el: HTMLElement | null): void => {
    if (el && el.textContent !== saved.current) el.textContent = saved.current
  }, [])

  // React does not draw the text: it would fight with what is being typed.
  useLayoutEffect(() => {
    if (document.activeElement !== ref.current) show(ref.current)
  }, [title, show])

  const commit = useCallback(
    async (el: HTMLElement | null): Promise<void> => {
      const next = (el?.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (!el || !next || next === saved.current) return
      await renameTreeNode(id, next)
    },
    [id, renameTreeNode]
  )

  // The chapter is left by a shortcut, or the window closes: no blur comes.
  useLayoutEffect(() => {
    const el = ref.current
    return () => void commit(el)
  }, [commit])
  useEffect(() => registerFlusher(() => commit(ref.current)), [commit])

  return (
    <h1
      ref={ref}
      className="editor__doc-title"
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck={false}
      title={t('tree.rename')}
      onBlur={(e) => {
        const el = e.currentTarget
        // What is in the project now: also after an empty name, or a failure.
        void commit(el).then(() =>
          setTimeout(() => {
            if (document.activeElement !== el) show(el)
          })
        )
      }}
      onKeyDown={(e) => {
        // Enter that ends a word in an input method is not ours.
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter') {
          e.preventDefault()
          onLeave()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          show(e.currentTarget)
          e.currentTarget.blur()
        }
      }}
    />
  )
}
