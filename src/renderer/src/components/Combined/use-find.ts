import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Node as PMNode } from '@tiptap/pm/model'
import { type ChapterEdit, writeChapter } from '@renderer/lib/chapter-io'
import { type Match, computeMatches } from '../Editor/search-extension'
import { type FindCall, type FindOptions, asQuery, lastFind } from '../Editor/find-options'
import { pageRange, pageText, replaceIn, type PageText } from './find-text'

/** Pause in typing before the search: a novel has a lot of single letters. */
const SEARCH_DELAY_MS = 120
/** With more matches than this the map shows none: it would be all marks. */
const MAX_MARKS = 3000

const ALL = 'combined-find'
const CURRENT = 'combined-find-current'

export interface FindChapter {
  id: string
  /** null: could not be read. */
  doc: PMNode | null
}

interface Hit extends Match {
  /** Index of the chapter. */
  chapter: number
}

interface Step {
  /** Matches replaced. */
  count: number
  changes: Array<{ id: string; before: PMNode; after: PMNode }>
}

// Text that could not be written is kept and tried again by chapter-io.
const save = (edit: ChapterEdit, onError: () => void): Promise<void> => writeChapter(edit).catch(onError)

interface Options {
  projectPath: string | null
  chapters: FindChapter[]
  scrollRef: React.RefObject<HTMLDivElement>
  /** The text of a chapter as it is saved now. */
  read: (id: string) => Promise<PMNode | null>
  /** These chapters have new text. */
  onChanged: (docs: Map<string, PMNode>) => void
  /** A chapter was changed from elsewhere: show it anew. */
  onStale: () => void
}

export interface CombinedFind {
  open: boolean
  call: FindCall
  show: (call?: Omit<FindCall, 'n'>) => void
  hide: () => void
  query: string
  options: FindOptions
  /** Nothing is found, and not because all of it was just replaced. */
  nothing: boolean
  search: (query: string, options: FindOptions) => void
  total: number
  /** From 1; 0 when nothing is found. */
  current: number
  go: (step: 1 | -1) => void
  replace: (replacement: string, all: boolean) => void
  busy: boolean
  saveFailed: boolean
  /** The last replacement that can be undone. */
  last: { count: number; chapters: number } | null
  undo: () => void
  /** Matches on the page, for the map. */
  marks: Range[]
  currentMark: Range | null
}

/** Find and replace over all the chapters of the combined view. */
export function useCombinedFind({ projectPath, chapters, scrollRef, read, onChanged, onStale }: Options): CombinedFind {
  const [open, setOpen] = useState(false)
  const [call, setCall] = useState<FindCall>({ n: 0 })
  const [query, setQuery] = useState('')
  const [options, setOptions] = useState<FindOptions>({ caseSensitive: false, wholeWord: false })
  /** What is searched for: follows the typing after a pause. */
  const [sought, setSought] = useState({ query: '', caseSensitive: false, wholeWord: false })
  /** The search whose matches were replaced. */
  const [replacedFor, setReplacedFor] = useState<typeof sought | null>(null)
  const [current, setCurrent] = useState(0)
  const [busy, setBusy] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [steps, setSteps] = useState<Step[]>([])
  const [marks, setMarks] = useState<Range[]>([])
  const [currentMark, setCurrentMark] = useState<Range | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Where to be among the next matches: at the first one seen, or after a replaced one. */
  const goal = useRef<'view' | { chapter: number; at: number } | null>(null)

  const hits = useMemo<Hit[]>(
    () =>
      !open || !sought.query
        ? []
        : chapters.flatMap((c, chapter) =>
            c.doc ? computeMatches(c.doc, sought.query, sought.caseSensitive, sought.wholeWord).map((m) => ({ ...m, chapter })) : []
          ),
    [open, sought, chapters]
  )

  // The rendered text of each chapter, read when first needed: anew for other chapters.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const texts = useMemo(() => new Map<number, PageText | null>(), [chapters])
  const rangeOf = useCallback(
    (hit: Hit | undefined): Range | null => {
      if (!hit) return null
      let text = texts.get(hit.chapter)
      if (text === undefined) {
        const el = scrollRef.current?.querySelectorAll('.combined__chapter')[hit.chapter]?.querySelector('.editor__prose')
        const doc = chapters[hit.chapter].doc
        text = el ? pageText(el) : null
        // Not the same text: better no mark than a mark on other words.
        if (text && doc) {
          let length = 0
          doc.descendants((n) => void (length += n.text?.length ?? 0))
          if (length !== text.length) text = null
        }
        texts.set(hit.chapter, text)
      }
      return text && pageRange(text, hit.at, hit.to - hit.from)
    },
    [texts, chapters, scrollRef]
  )

  const bringToView = useCallback(
    (hit: Hit | undefined) => {
      const scroll = scrollRef.current
      const rect = rangeOf(hit)?.getBoundingClientRect()
      if (!scroll || !rect) return
      const area = scroll.getBoundingClientRect()
      const by = (rect.top + rect.bottom) / 2 - (area.top + area.bottom) / 2
      // Sliding through several chapters is only a flicker: straight there.
      scroll.scrollBy({ top: by, behavior: Math.abs(by) < area.height * 1.5 ? 'smooth' : 'auto' })
    },
    [rangeOf, scrollRef]
  )

  // New matches: which of them is the current one.
  useLayoutEffect(() => {
    const wanted = goal.current
    goal.current = null
    if (hits.length === 0) {
      setCurrent(0)
      return
    }
    if (wanted === null) {
      setCurrent((n) => Math.min(n, hits.length - 1))
      return
    }
    const top = scrollRef.current?.getBoundingClientRect().top ?? 0
    const reached = (h: Hit): boolean =>
      wanted === 'view'
        ? (rangeOf(h)?.getBoundingClientRect().top ?? -Infinity) >= top
        : h.chapter > wanted.chapter || (h.chapter === wanted.chapter && h.at >= wanted.at)
    let lo = 0
    let hi = hits.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (reached(hits[mid])) hi = mid
      else lo = mid + 1
    }
    const next = lo % hits.length
    setCurrent(next)
    bringToView(hits[next])
  }, [hits, rangeOf, bringToView, scrollRef])

  // Marks on the text itself, only near the part that is seen.
  useLayoutEffect(() => {
    const scroll = scrollRef.current
    if (!scroll || hits.length === 0) return
    const seen = new Set<number>()
    const sections = [...scroll.querySelectorAll('.combined__chapter')]
    const paint = (): void => {
      const all = new Highlight()
      for (const h of hits) {
        const r = seen.has(h.chapter) ? rangeOf(h) : null
        if (r) all.add(r)
      }
      CSS.highlights.set(ALL, all)
    }
    const watch = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const i = sections.indexOf(e.target)
          if (e.isIntersecting) seen.add(i)
          else seen.delete(i)
        }
        paint()
      },
      { root: scroll, rootMargin: '50% 0px' }
    )
    sections.forEach((s) => watch.observe(s))
    return () => {
      watch.disconnect()
      CSS.highlights.delete(ALL)
    }
  }, [hits, rangeOf, scrollRef])
  useLayoutEffect(() => {
    const range = rangeOf(hits[current])
    if (!range) return
    const mark = new Highlight(range)
    mark.priority = 1
    CSS.highlights.set(CURRENT, mark)
    return () => void CSS.highlights.delete(CURRENT)
  }, [hits, current, rangeOf])
  useEffect(() => {
    setMarks(hits.length > MAX_MARKS ? [] : hits.map(rangeOf).filter((r): r is Range => r !== null))
  }, [hits, rangeOf])
  useEffect(() => setCurrentMark(rangeOf(hits[current])), [hits, current, rangeOf])

  const settle = (q: string, o: FindOptions): void => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    goal.current = 'view'
    setSought({ query: q, ...o })
  }
  const search = (q: string, o: FindOptions): void => {
    Object.assign(lastFind, { query: q, ...o })
    setQuery(q)
    setOptions(o)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => settle(q, o), SEARCH_DELAY_MS)
  }
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    []
  )

  const go = (step: 1 | -1): void => {
    // Enter before the pause is over: search now.
    if (timer.current) return settle(query, options)
    if (hits.length === 0) return
    const next = (current + step + hits.length) % hits.length
    setCurrent(next)
    bringToView(hits[next])
  }

  const show = (next: Omit<FindCall, 'n'> = {}): void => {
    setCall(({ n }) => ({ ...next, n: n + 1 }))
    setOpen(true)
    const selection = window.getSelection()
    const inText = scrollRef.current?.contains(selection?.anchorNode ?? null)
    const chosen = next.step || !inText ? '' : asQuery(selection?.toString() ?? '')
    if (chosen || !open) {
      const o = { caseSensitive: lastFind.caseSensitive, wholeWord: lastFind.wholeWord }
      const q = chosen || lastFind.query
      search(q, o)
      settle(q, o)
    } else if (next.step) go(next.step)
  }

  const working = useRef(false)
  /** Write changed chapters, if they are still what is shown. */
  const change = async (changes: Step['changes'], keep = false): Promise<boolean> => {
    if (!projectPath || changes.length === 0) return false
    // Undo is here only while the view is open: a copy of the book stays.
    if (keep) await window.api.backup.snapshot(projectPath, 'replace').catch(() => null)
    const now = await Promise.all(changes.map((c) => read(c.id)))
    if (changes.some((c, i) => !now[i]?.eq(c.before))) {
      onStale()
      return false
    }
    setSaveFailed(false)
    await Promise.all(
      changes.map((c) => save({ path: projectPath, docId: c.id, doc: c.after }, () => setSaveFailed(true)))
    )
    onChanged(new Map(changes.map((c) => [c.id, c.after])))
    return true
  }
  const exclusively = async (work: () => Promise<void>): Promise<void> => {
    if (working.current) return
    working.current = true
    setBusy(true)
    try {
      await work()
    } catch {
      // A chapter that cannot be read: nothing was changed.
      onStale()
    } finally {
      working.current = false
      setBusy(false)
    }
  }

  const replace = (replacement: string, all: boolean): void => {
    // What is found is not what is typed yet.
    if (timer.current) return settle(query, options)
    const chosen = all ? hits : hits.slice(current, current + 1)
    if (chosen.length === 0) return
    void exclusively(async () => {
      const byChapter = new Map<number, Hit[]>()
      for (const h of chosen) byChapter.set(h.chapter, [...(byChapter.get(h.chapter) ?? []), h])
      const changes = [...byChapter].flatMap(([i, list]) => {
        const { id, doc } = chapters[i]
        return doc ? [{ id, before: doc, after: replaceIn(doc, list, replacement) }] : []
      })
      // On to the next one, past what was put in: it may hold the same word.
      if (!all) goal.current = { chapter: chosen[0].chapter, at: chosen[0].at + replacement.length }
      if (await change(changes, all && changes.length > 1)) {
        setSteps((s) => [...s, { count: chosen.length, changes }])
        setReplacedFor(sought)
      } else goal.current = null
    })
  }

  const undo = (): void => {
    const step = steps[steps.length - 1]
    if (!step) return
    void exclusively(async () => {
      await change(step.changes.map((c) => ({ id: c.id, before: c.after, after: c.before })))
      // Changed from elsewhere since: this step cannot be undone any more.
      setSteps((s) => s.filter((x) => x !== step))
    })
  }

  const last = steps[steps.length - 1]
  return {
    open,
    call,
    show,
    hide: () => setOpen(false),
    query,
    options,
    nothing: sought.query.trim() !== '' && hits.length === 0 && replacedFor !== sought,
    search,
    total: hits.length,
    current: hits.length > 0 ? current + 1 : 0,
    go,
    replace,
    busy,
    saveFailed,
    last: last ? { count: last.count, chapters: last.changes.length } : null,
    undo,
    marks,
    currentMark
  }
}
