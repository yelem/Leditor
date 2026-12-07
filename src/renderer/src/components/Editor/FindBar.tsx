import { useEffect, useRef, useState } from 'react'
import { useEditorState, type Editor } from '@tiptap/react'
import { searchKey } from './search-extension'
import { useT } from '@renderer/lib/i18n'
import { Icon } from '@renderer/components/common/Icon'

interface FindBarProps {
  editor: Editor | null
  onClose: () => void
  /** Called after jumping to a match — to center it in the window. */
  onNavigate?: () => void
  /** Start with this search (from the project search) and select its n-th match. */
  initial?: { query: string; caseSensitive: boolean; index: number }
}

/** Find & replace bar (Ctrl+F). */
export function FindBar({ editor, onClose, onNavigate, initial }: FindBarProps): JSX.Element {
  const t = useT()
  const [query, setQuery] = useState(initial?.query ?? '')
  const [replace, setReplace] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(initial?.caseSensitive ?? false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  // A search handed over from the project search: run it and go to the hit.
  useEffect(() => {
    // An empty query only opens the bar (the "find in chapter" command).
    if (!initial || !editor || !initial.query) return
    // Two separate commands: inside one chain the search plugin's state is
    // still the old one, so searchGoto would not see the new matches.
    editor.commands.setSearch(initial.query, initial.caseSensitive)
    editor.commands.searchGoto(initial.index)
    onNavigate?.()
    // Runs once per handed-over search; onNavigate is stable enough here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial, editor])

  // Subscribe to the match counter (the editor itself no longer re-renders
  // its children on every transaction).
  const { total, current } = useEditorState({
    editor,
    selector: ({ editor: ed }) => {
      const st = ed ? searchKey.getState(ed.state) : undefined
      const n = st?.matches.length ?? 0
      return { total: n, current: n > 0 ? (st?.current ?? 0) + 1 : 0 }
    }
  }) ?? { total: 0, current: 0 }

  const next = (): void => {
    editor?.chain().searchNext().run()
    onNavigate?.()
  }
  const prev = (): void => {
    editor?.chain().searchPrev().run()
    onNavigate?.()
  }

  const applySearch = (q: string, cs: boolean): void => {
    editor?.chain().setSearch(q, cs).run()
    if (q) onNavigate?.()
  }

  return (
    <div className="find">
      <div className="find__row">
        <input
          ref={inputRef}
          className="find__input"
          placeholder={t('find.placeholder')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            applySearch(e.target.value, caseSensitive)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              if (e.shiftKey) prev()
              else next()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              onClose()
            }
          }}
        />
        <span className="find__count">
          {query ? (total > 0 ? `${current}/${total}` : t('find.none')) : ''}
        </span>
        <button
          type="button"
          className="find__nav"
          title={t('find.prev')}
          disabled={total === 0}
          onClick={prev}
        >
          ▲
        </button>
        <button
          type="button"
          className="find__nav"
          title={t('find.next')}
          disabled={total === 0}
          onClick={next}
        >
          ▼
        </button>
        <label className="find__cs" title={t('find.caseSensitive')}>
          <input
            type="checkbox"
            checked={caseSensitive}
            onChange={(e) => {
              setCaseSensitive(e.target.checked)
              applySearch(query, e.target.checked)
            }}
          />
          Aa
        </label>
        <button type="button" className="find__close" title={t('find.close')} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>

      <div className="find__row">
        <input
          className="find__input"
          placeholder={t('find.replacePlaceholder')}
          value={replace}
          onChange={(e) => setReplace(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              onClose()
            }
          }}
        />
        <button
          type="button"
          className="find__btn"
          disabled={total === 0}
          onClick={() => editor?.chain().replaceCurrent(replace).run()}
        >
          {t('find.replace')}
        </button>
        <button
          type="button"
          className="find__btn"
          disabled={total === 0}
          onClick={() => editor?.chain().replaceAll(replace).run()}
        >
          {t('find.replaceAll')}
        </button>
      </div>
    </div>
  )
}
