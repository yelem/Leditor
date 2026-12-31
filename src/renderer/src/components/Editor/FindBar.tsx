import { useCallback, useEffect, useRef, useState } from 'react'
import { useEditorState, type Editor } from '@tiptap/react'
import { useT } from '@renderer/lib/i18n'
import { useUi } from '@renderer/store'
import { type Match, searchKey } from './search-extension'
import { FindFields } from './FindFields'
import { ScrollMarks } from './ScrollMarks'
import { type FindCall, type FindOptions, asQuery, lastFind } from './find-options'

interface FindBarProps {
  editor: Editor | null
  /** The chapter that is loaded: another one is searched anew. */
  docId: string | null
  scrollRef: React.RefObject<HTMLElement>
  call: FindCall
  onClose: () => void
  /** Called after jumping to a match — to bring it into view. */
  onNavigate?: () => void
  /** Start with this search (from the project search) and select its n-th match. */
  initial?: { query: string; caseSensitive: boolean; index: number }
}

const NO_MATCHES: Match[] = []

/** Find & replace bar (Ctrl+F). */
export function FindBar({ editor, docId, scrollRef, call, onClose, onNavigate, initial }: FindBarProps): JSX.Element {
  const t = useT()
  const [query, setQuery] = useState(initial?.query || lastFind.query)
  const [options, setOptions] = useState<FindOptions>(
    // The project search knows no whole words, and its n-th match is counted without them.
    initial?.query ? { caseSensitive: initial.caseSensitive, wholeWord: false } : { ...lastFind }
  )
  const { searchAll } = useUi()
  const [replaced, setReplaced] = useState<number | null>(null)
  /** Replacements that can be undone from here: until the text is changed otherwise. */
  const done = useRef<{ steps: number; doc: unknown }>({ steps: 0, doc: null })
  const noteDone = (steps: number): void => {
    done.current = { steps, doc: editor?.state.doc }
  }
  const canUndo = (): boolean => done.current.steps > 0 && done.current.doc === editor?.state.doc
  const undo = (): void => {
    if (!editor || !canUndo()) return
    editor.commands.undo()
    noteDone(done.current.steps - 1)
    setReplaced(null)
  }
  /** Where the search began: more letters look on from there, not from the match before. */
  const anchor = useRef(0)

  const run = useCallback(
    (q: string, o: FindOptions, select: boolean): void => {
      Object.assign(lastFind, { query: q, caseSensitive: o.caseSensitive, wholeWord: o.wholeWord })
      setQuery(q)
      setOptions({ caseSensitive: o.caseSensitive, wholeWord: o.wholeWord })
      setReplaced(null)
      editor?.commands.setSearch(q, o.caseSensitive, o.wholeWord, anchor.current, select)
    },
    [editor]
  )
  const step = (by: 1 | -1): void => {
    if (!editor) return
    if (by === 1) editor.commands.searchNext()
    else editor.commands.searchPrev()
    anchor.current = editor.state.selection.from
    onNavigate?.()
  }

  // Each call for the bar, the first one too.
  useEffect(() => {
    if (!editor) return
    if (initial?.query && call.n === 0) {
      // Two separate commands: inside one chain the search plugin's state is
      // still the old one, so searchGoto would not see the new matches.
      run(initial.query, { caseSensitive: initial.caseSensitive, wholeWord: false }, false)
      editor.commands.searchGoto(initial.index)
      anchor.current = editor.state.selection.from
      onNavigate?.()
      return
    }
    const { from, to } = editor.state.selection
    anchor.current = from
    const st = searchKey.getState(editor.state)
    const found = st?.matches[st.current]
    // The selected word, unless it is the match one is at.
    const chosen =
      call.step || (found && found.from === from && found.to === to)
        ? ''
        : asQuery(editor.state.doc.textBetween(from, to, '\n', '\ufffc'))
    if (chosen) run(chosen, options, true)
    else if (!st?.query && query) run(query, options, false)
    if (call.step) step(call.step)
    // Once for each call.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call, editor])

  // Another chapter in the same pane.
  const shown = useRef(docId)
  useEffect(() => {
    if (!docId || shown.current === docId) return
    shown.current = docId
    anchor.current = editor?.state.selection.from ?? 0
    run(query, options, false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId])

  // Subscribe to the matches (the editor itself no longer re-renders its
  // children on every transaction).
  const { matches, at, undoable } = useEditorState({
    editor,
    selector: ({ editor: ed }) => {
      const st = ed ? searchKey.getState(ed.state) : undefined
      return { matches: st?.matches ?? NO_MATCHES, at: st?.current ?? 0, undoable: ed?.state.doc === done.current.doc }
    },
    equalityFn: (a, b) => a.matches === b?.matches && a.at === b?.at && a.undoable === b?.undoable
  }) ?? { matches: NO_MATCHES, at: 0, undoable: false }
  const topOf = (n: number): number | null => {
    try {
      return editor?.view.coordsAtPos(matches[n].from).top ?? null
    } catch {
      return null
    }
  }

  return (
    <>
      <FindFields
        query={query}
        {...options}
        onSearch={(q, o) => {
          run(q, o, true)
          if (q) onNavigate?.()
        }}
        total={matches.length}
        current={matches.length > 0 ? at + 1 : 0}
        onNext={() => step(1)}
        onPrev={() => step(-1)}
        onReplace={(replacement) => {
          const before = editor?.state.doc
          const steps = canUndo() ? done.current.steps : 0
          editor?.commands.replaceCurrent(replacement)
          // On another place it only went to the match.
          if (editor && editor.state.doc !== before) noteDone(steps + 1)
          anchor.current = editor?.state.selection.from ?? 0
          onNavigate?.()
        }}
        onReplaceAll={(replacement) => {
          const steps = canUndo() ? done.current.steps : 0
          editor?.commands.replaceAll(replacement)
          noteDone(steps + 1)
          setReplaced(matches.length)
        }}
        onUndo={() => canUndo() && (undo(), true)}
        onClose={onClose}
        call={call}
        onEnter={() => {
          anchor.current = editor?.state.selection.from ?? 0
        }}
      >
        {query.trim() && matches.length === 0 && replaced === null && (
          <div className="find__done find__none">
            <span role="status">{t('find.none')}</span>
            <button
              type="button"
              className="find__btn"
              onClick={() => searchAll({ query: query.trim(), caseSensitive: options.caseSensitive })}
            >
              {t('find.allChapters')}
            </button>
          </div>
        )}
        {replaced !== null && (
          <div className="find__done" role="status">
            {t('find.replacedHere', { n: replaced })}
            {undoable && (
              <button type="button" className="find__btn" onClick={undo}>
                {t('fmt.undo')}
              </button>
            )}
          </div>
        )}
      </FindFields>
      <ScrollMarks scrollRef={scrollRef} count={matches.length} current={at} topOf={topOf} places={matches} />
    </>
  )
}
