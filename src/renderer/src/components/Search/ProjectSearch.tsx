import { useEffect, useMemo, useRef, useState } from 'react'
import type { ProjectSearchResult } from '@shared/search-types'
import { useProject, useUi } from '@renderer/store'
import { indexTree } from '@renderer/lib/tree'
import { flushAll } from '@renderer/lib/flush-registry'
import { useT } from '@renderer/lib/i18n'
import './search.css'
import { Icon } from '@renderer/components/common/Icon'

/** Delay after the last keystroke before searching. */
const SEARCH_DELAY_MS = 250

/** Search across every chapter of the project (Ctrl+Shift+F). */
export function ProjectSearch(): JSX.Element {
  const t = useT()
  const { projectPath, manifest, selectDocument } = useProject()
  const { searchFocusTick, setPendingFind, pendingSearch, clearPendingSearch } = useUi()
  const [query, setQuery] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [result, setResult] = useState<ProjectSearchResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const inputRef = useRef<HTMLInputElement>(null)
  const seqRef = useRef(0)

  const titles = useMemo(() => indexTree(manifest?.tree ?? []).nodeOf, [manifest])

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [searchFocusTick])

  // Sent on from the search in one chapter.
  useEffect(() => {
    if (!pendingSearch) return
    setQuery(pendingSearch.query)
    setCaseSensitive(pendingSearch.caseSensitive)
    clearPendingSearch()
  }, [pendingSearch, clearPendingSearch])

  // Search after a pause in typing. Unsaved edits are written first: the
  // search reads the chapters from disk. Only the latest answer is shown.
  useEffect(() => {
    const q = query.trim()
    if (!projectPath || !q) {
      seqRef.current++
      setResult(null)
      setBusy(false)
      return
    }
    const seq = ++seqRef.current
    setBusy(true)
    const timer = setTimeout(() => {
      void flushAll()
        .then(() => window.api.project.search(projectPath, q, caseSensitive))
        .then((r) => {
          if (seq === seqRef.current) setResult(r)
        })
        .catch(() => {
          if (seq === seqRef.current) setResult({ results: [], truncated: false })
        })
        .finally(() => {
          if (seq === seqRef.current) setBusy(false)
        })
    }, SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [query, caseSensitive, projectPath])

  const total = result?.results.reduce((sum, d) => sum + d.total, 0) ?? 0

  const open = (docId: string, index: number): void => {
    selectDocument(docId)
    setPendingFind({ docId, query: query.trim(), caseSensitive, index })
  }

  const toggle = (docId: string): void =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(docId)) next.delete(docId)
      else next.add(docId)
      return next
    })

  return (
    <div className="psearch">
      <div className="psearch__form">
        <input
          ref={inputRef}
          className="psearch__input"
          value={query}
          placeholder={t('search.placeholder')}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setQuery('')
          }}
          disabled={!manifest}
          spellCheck={false}
        />
        <button
          type="button"
          className={`psearch__case${caseSensitive ? ' is-active' : ''}`}
          title={t('find.caseSensitive')}
          aria-pressed={caseSensitive}
          onClick={() => setCaseSensitive((v) => !v)}
        >
          Aa
        </button>
      </div>

      {query.trim() && (
        <div className="psearch__summary">
          {busy && !result
            ? t('search.searching')
            : total === 0
              ? t('search.none')
              : t('search.count', { n: total, docs: result?.results.length ?? 0 })}
          {result?.truncated && <span className="psearch__truncated">{t('search.truncated')}</span>}
        </div>
      )}

      <div className="psearch__results">
        {result?.results.map((doc) => {
          const isCollapsed = collapsed.has(doc.docId)
          return (
            <div className="psearch__doc" key={doc.docId}>
              <button type="button" className="psearch__doc-head" onClick={() => toggle(doc.docId)}>
                <Icon name={isCollapsed ? 'chevronRight' : 'chevronDown'} size={12} className="psearch__twisty" />
                <span className="psearch__doc-title">
                  {titles.get(doc.docId)?.title ?? t('editor.document')}
                </span>
                <span className="psearch__badge">{doc.total}</span>
              </button>
              {!isCollapsed && (
                <ul className="psearch__hits">
                  {doc.hits.map((hit) => (
                    <li key={hit.index}>
                      <button
                        type="button"
                        className="psearch__hit"
                        onClick={() => open(doc.docId, hit.index)}
                      >
                        {hit.before}
                        <mark>{hit.match}</mark>
                        {hit.after}
                      </button>
                    </li>
                  ))}
                  {doc.hits.length < doc.total && (
                    <li className="psearch__more">
                      {t('search.moreInChapter', { n: doc.total - doc.hits.length })}
                    </li>
                  )}
                </ul>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
