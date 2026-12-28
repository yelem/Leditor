import { useEffect, useState } from 'react'
import { useEditorState, type Editor } from '@tiptap/react'
import { searchKey } from './search-extension'
import { FindFields } from './FindFields'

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
  const [query, setQuery] = useState(initial?.query ?? '')
  const [caseSensitive, setCaseSensitive] = useState(initial?.caseSensitive ?? false)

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
    <FindFields
      query={query}
      caseSensitive={caseSensitive}
      onSearch={(q, cs) => {
        setQuery(q)
        setCaseSensitive(cs)
        applySearch(q, cs)
      }}
      total={total}
      current={current}
      onNext={next}
      onPrev={prev}
      onReplace={(replacement) => editor?.chain().replaceCurrent(replacement).run()}
      onReplaceAll={(replacement) => editor?.chain().replaceAll(replacement).run()}
      onClose={onClose}
    />
  )
}
