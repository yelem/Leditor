import { useEffect, useMemo, useState } from 'react'
import type { DocActivity, DocDay, ProjectStatsReport, WritingDay } from '@shared/stats-types'
import type { TreeNode } from '@shared/project-types'
import type { UiLanguage } from '@shared/settings-types'
import { LANGUAGE_LOCALES, type TranslationKey } from '@shared/i18n'
import {
  CHAPTER_SORTS,
  EMPTY_DAY,
  addDays,
  charsEstimated,
  dayKey,
  daysIn,
  docDay,
  daysOfDocs,
  isChapterSort,
  periodSummary,
  sortChapters,
  yearGrid,
  type ChapterSort,
  type FirstDay,
  type PeriodSummary,
  type StatsUnit
} from '@shared/stats-model'
import { useProject, useSettings } from '@renderer/store'
import { collectDocuments, documentsIn, documentsWithPath } from '@renderer/lib/tree'
import { flushAll } from '@renderer/lib/flush-registry'
import { useT } from '@renderer/lib/i18n'
import './stats.css'
import { Icon } from '@renderer/components/common/Icon'
import { useFrameDim } from '@renderer/lib/frame-dim'

/** Days shown in the chart. */
const DAYS = 30
/** Characters in an author's sheet (авторский лист) — the measure used by Russian publishers. */
/** The page or sheet a book is measured by, where the language is spoken. */
const SHEET: Record<UiLanguage, { of: 'chars' | 'words'; n: number }> = {
  en: { of: 'words', n: 250 },
  de: { of: 'chars', n: 1800 },
  es: { of: 'words', n: 250 },
  fr: { of: 'chars', n: 1500 },
  it: { of: 'chars', n: 1800 },
  ja: { of: 'chars', n: 400 },
  pl: { of: 'chars', n: 40_000 },
  pt: { of: 'words', n: 250 },
  ru: { of: 'chars', n: 40_000 },
  uk: { of: 'chars', n: 40_000 },
  zh: { of: 'chars', n: 1000 }
}
/** Silent reading speed, words per minute. */
const READING_WPM = 200

/** Shortest bar drawn in the chapter list, as a share of the longest chapter. */
const MIN_BAR = 0.02

/** Where the chosen order of the chapter list is remembered. */
const SORT_KEY = 'leditor:stats-sort'

/** Where the chosen unit, words or characters, is remembered. */
const UNIT_KEY = 'leditor:stats-unit'
/** Characters per word when there is no text to take the average of. */
const CHARS_PER_WORD = 6

const SORT_LABELS: Record<ChapterSort, TranslationKey> = {
  recent: 'stats.sortRecent',
  tree: 'stats.sortTree',
  words: 'stats.sortWords'
}

type ChartView = 'month' | 'year' | 'table'

function savedSort(): ChapterSort {
  try {
    const v = localStorage.getItem(SORT_KEY)
    return isChapterSort(v) ? v : 'recent'
  } catch {
    return 'recent'
  }
}

function savedUnit(): StatsUnit {
  try {
    return localStorage.getItem(UNIT_KEY) === 'chars' ? 'chars' : 'words'
  } catch {
    return 'words'
  }
}

/** The last `count` days, oldest first, with their totals. */
function lastDays(days: Record<string, WritingDay>, count: number): Array<{ key: string; date: Date; day: WritingDay }> {
  const out: Array<{ key: string; date: Date; day: WritingDay }> = []
  const today = new Date()
  for (let i = count - 1; i >= 0; i--) {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i)
    const key = dayKey(date)
    out.push({ key, date, day: days[key] ?? EMPTY_DAY })
  }
  return out
}

/** Consecutive days with writing, ending today (or yesterday, if today is still empty). */
function streak(days: Record<string, WritingDay>): number {
  const today = new Date()
  let offset = (days[dayKey(today)]?.added ?? 0) > 0 ? 0 : 1
  let n = 0
  for (;;) {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset)
    if ((days[dayKey(date)]?.added ?? 0) <= 0) return n
    n++
    offset++
  }
}

/** A line of the chapter list: a folder or a chapter, at its depth in the tree. */
interface ChapterRow {
  id: string
  kind: 'folder' | 'document'
  title: string
  depth: number
  /** Its size in the chosen unit. */
  words: number
  /** Folders above the chapter, shown in the flat (sorted) list. */
  path?: string
}

/**
 * The project tree as list lines, in the tree's order, folders above their
 * chapters. Chapters without a word are left out unless `withEmpty` (the open
 * chapter always stays); a folder with nothing left in it is left out too.
 * Returns the lines and how many chapters were left out.
 */
function chapterRows(
  tree: TreeNode[],
  wordsOf: (id: string) => number,
  openId: string | null,
  withEmpty: boolean
): { rows: ChapterRow[]; hidden: number } {
  let hidden = 0
  const walk = (nodes: TreeNode[], depth: number): { rows: ChapterRow[]; words: number } => {
    const rows: ChapterRow[] = []
    let words = 0
    for (const n of nodes) {
      if (n.type === 'document') {
        const w = wordsOf(n.id)
        words += w
        if (w > 0 || withEmpty || n.id === openId) {
          rows.push({ id: n.id, kind: 'document', title: n.title, depth, words: w })
        } else hidden++
        // A chapter's own sub-chapters, if any, under it.
        if (n.children.length > 0) {
          const sub = walk(n.children, depth + 1)
          rows.push(...sub.rows)
          words += sub.words
        }
      } else {
        const sub = walk(n.children, depth + 1)
        words += sub.words
        if (sub.rows.length > 0) {
          rows.push({ id: n.id, kind: 'folder', title: n.title, depth, words: sub.words }, ...sub.rows)
        }
      }
    }
    return { rows, words }
  }
  return { rows: walk(tree, 0).rows, hidden }
}

/** Chapters as a flat list (no folders), for the sorted views. */
function flatRows(
  tree: TreeNode[],
  wordsOf: (id: string) => number,
  openId: string | null,
  withEmpty: boolean
): { rows: ChapterRow[]; hidden: number } {
  let hidden = 0
  const rows: ChapterRow[] = []
  for (const d of documentsWithPath(tree)) {
    const words = wordsOf(d.id)
    if (words > 0 || withEmpty || d.id === openId) {
      rows.push({ id: d.id, kind: 'document', title: d.title, depth: 0, words, path: d.path || undefined })
    } else hidden++
  }
  return { rows, hidden }
}

/** One of the week / month cards. */
function PeriodCard({
  title,
  summary,
  unitLabel,
  previousLabel,
  withTime,
  nf,
  df,
  hours,
  t
}: {
  title: string
  summary: PeriodSummary
  unitLabel: string
  withTime: boolean
  previousLabel: string
  nf: Intl.NumberFormat
  df: Intl.DateTimeFormat
  hours: (minutes: number) => string
  t: ReturnType<typeof useT>
}): JSX.Element {
  const line = (label: string, value: string): JSX.Element => (
    <div className="stats__period-line">
      <span>{label}</span>
      <span className="stats__period-val">{value}</span>
    </div>
  )
  return (
    <div className="stats__period">
      <div className="stats__tile-label">{title}</div>
      <div className="stats__period-head">
        <span className="stats__tile-value">{nf.format(summary.words)}</span>
        <span className="stats__tile-note">{unitLabel}</span>
      </div>
      {line(
        t('stats.activeDays'),
        t('stats.ofDays', { n: summary.activeDays, total: summary.elapsedDays })
      )}
      {line(
        t('stats.bestDay'),
        summary.best ? `${df.format(summary.best.date)}, ${nf.format(summary.best.added)}` : '—'
      )}
      {withTime && line(t('stats.time'), summary.minutes > 0 ? hours(summary.minutes) : '—')}
      {line(previousLabel, nf.format(summary.previous))}
    </div>
  )
}

interface StatsDialogProps {
  /** Only these chapters (and those in these folders); all of the project when omitted. */
  only?: string[]
  onClose: () => void
}

/**
 * Statistics of the project, or of chapters picked in it: totals, the week and
 * month, the daily chart and year map, words per chapter. The time spent and
 * the year are known for the project only.
 */
export function StatsDialog({ only, onClose }: StatsDialogProps): JSX.Element {
  // The OS-drawn window frame cannot be covered by the backdrop: darken it too.
  useFrameDim(true)
  const t = useT()
  const { settings } = useSettings()
  const { projectPath, manifest, activeDocId } = useProject()
  const [report, setReport] = useState<ProjectStatsReport | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const [heatHover, setHeatHover] = useState<string | null>(null)
  const [view, setView] = useState<ChartView>('month')
  const [showEmpty, setShowEmpty] = useState(false)
  const [sort, setSortState] = useState<ChapterSort>(savedSort)
  const [unit, setUnitState] = useState<StatsUnit>(savedUnit)
  const chars = unit === 'chars'
  const locale = LANGUAGE_LOCALES[settings.language]
  const sheet = SHEET[settings.language]
  // Sunday-first weeks for English, Monday-first for the others.
  const firstDay: FirstDay = ['en', 'ja', 'pt'].includes(settings.language) ? 0 : 1
  const nf = useMemo(() => new Intl.NumberFormat(locale), [locale])
  const df = useMemo(() => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }), [locale])
  const dfYear = useMemo(
    () => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }),
    [locale]
  )
  const monthFmt = useMemo(() => new Intl.DateTimeFormat(locale, { month: 'short' }), [locale])
  const weekdayFmt = useMemo(() => new Intl.DateTimeFormat(locale, { weekday: 'short' }), [locale])
  const timeFmt = useMemo(() => new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }), [locale])
  const rtf = useMemo(() => new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' }), [locale])

  const setSort = (value: ChapterSort): void => {
    setSortState(value)
    try {
      localStorage.setItem(SORT_KEY, value)
    } catch {
      // Not remembered: the list is still sorted for now.
    }
  }

  const setUnit = (value: StatsUnit): void => {
    setUnitState(value)
    try {
      localStorage.setItem(UNIT_KEY, value)
    } catch {
      // Not remembered: shown in it for now.
    }
  }

  useEffect(() => {
    if (!projectPath) return
    let cancelled = false
    // Unsaved edits first: the counts come from the files.
    void flushAll()
      .then(() => window.api.project.statsReport(projectPath))
      .then((r) => {
        if (!cancelled) setReport(r)
      })
      .catch(() => {
        if (!cancelled) setReport({ perDoc: {}, days: {}, docs: {} })
      })
    return () => {
      cancelled = true
    }
  }, [projectPath])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const now = new Date()
  const todayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const tree = manifest?.tree ?? []
  const docs = useMemo(
    () => (only ? documentsIn(manifest?.tree ?? [], new Set(only)) : collectDocuments(manifest?.tree ?? [])),
    [manifest, only]
  )
  const perDoc = report?.perDoc ?? {}
  const totals = docs.reduce(
    (acc, d) => ({
      words: acc.words + (perDoc[d.id]?.words ?? 0),
      chars: acc.chars + (perDoc[d.id]?.chars ?? 0)
    }),
    { words: 0, chars: 0 }
  )
  const perWord = totals.words > 0 ? totals.chars / totals.words : CHARS_PER_WORD
  const recorded = report?.docs ?? {}
  const activity: Record<string, DocActivity> = Object.fromEntries(
    Object.entries(recorded).map(([id, a]) => [id, { ...a, days: daysIn(a.days, unit, perWord) }])
  )
  // Size of each chapter. Chapters without a word are folded away: a long tail
  // of empty drafts pushed the chapter being written far down the list.
  const wordsOf = (id: string): number => perDoc[id]?.[unit] ?? 0
  const listed = only
    ? { rows: docs.map((d): ChapterRow => ({ ...d, kind: 'document', depth: 0, words: wordsOf(d.id) })), hidden: 0 }
    : sort === 'tree'
      ? chapterRows(tree, wordsOf, activeDocId, showEmpty)
      : flatRows(tree, wordsOf, activeDocId, showEmpty)
  const chapterList = sortChapters(listed.rows, sort, activity)
  const emptyTotal = only ? 0 : showEmpty ? docs.filter((d) => wordsOf(d.id) === 0).length : listed.hidden
  const days = only ? daysOfDocs(activity, docs.map((d) => d.id)) : daysIn(report?.days ?? {}, unit, perWord)
  // As far back as something is shown: the previous month, or the year.
  const shownFrom = dayKey(addDays(todayDate, view === 'year' ? -371 : -62))
  const sources = only ? docs.map((d) => recorded[d.id]?.days ?? {}) : [report?.days ?? {}]
  const estimated = chars && sources.some((s) => charsEstimated(s, shownFrom))
  const series = lastDays(days, DAYS)
  const today = series[series.length - 1].day
  const active = series.filter((s) => s.day.added > 0)
  const avg = active.length > 0 ? Math.round(active.reduce((a, s) => a + s.day.added, 0) / active.length) : 0
  const minutes = series.reduce((a, s) => a + s.day.minutes, 0)
  const max = Math.max(1, ...series.map((s) => s.day.added))
  const maxDocWords = Math.max(1, ...docs.map((d) => wordsOf(d.id)))
  const week = periodSummary(days, 'week', todayDate, firstDay)
  const month = periodSummary(days, 'month', todayDate, firstDay)
  const year = view === 'year' ? yearGrid(days, todayDate, firstDay) : null

  const hours = (m: number): string =>
    m >= 60 ? t('stats.hoursMinutes', { h: Math.floor(m / 60), m: m % 60 }) : t('stats.minutes', { m })

  /** "just now", "5 min ago", "14:05" (today), "yesterday", "12 Dec". */
  const edited = (iso: string | undefined): string => {
    if (!iso) return ''
    const at = new Date(iso)
    const mins = Math.floor((now.getTime() - at.getTime()) / 60_000)
    if (mins < 1) return t('stats.justNow')
    if (mins < 60) return rtf.format(-mins, 'minute')
    if (dayKey(at) === dayKey(now)) return timeFmt.format(at)
    const dayDiff = Math.round(
      (todayDate.getTime() - new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()) / 86_400_000
    )
    if (dayDiff === 1) return rtf.format(-1, 'day')
    return at.getFullYear() === now.getFullYear() ? df.format(at) : dfYear.format(at)
  }

  const addedText = (n: number): string => t(chars ? 'stats.charsAdded' : 'stats.wordsAdded', { n: nf.format(n) })

  /** "+340" for words added; "−20" if only removed; empty otherwise. */
  const addedCell = (d: DocDay): { text: string; cls: string } => {
    if (d.added > 0) return { text: `+${nf.format(d.added)}`, cls: 'stats__today is-up' }
    if (d.removed > 0) return { text: `−${nf.format(d.removed)}`, cls: 'stats__today' }
    return { text: '', cls: 'stats__today' }
  }

  // A folder line in the tree view: the sum of its chapters' days, the latest edit.
  const folderActivity = (index: number): { added: number; last?: string } => {
    const depth = chapterList[index].depth
    let added = 0
    let last: string | undefined
    for (let i = index + 1; i < chapterList.length && chapterList[i].depth > depth; i++) {
      const r = chapterList[i]
      if (r.kind !== 'document') continue
      added += docDay(activity[r.id], todayDate).added
      const l = activity[r.id]?.last
      if (l && (!last || l > last)) last = l
    }
    return { added, last }
  }

  const tile = (label: string, value: string, note?: string): JSX.Element => (
    <div className="stats__tile">
      <div className="stats__tile-label">{label}</div>
      <div className="stats__tile-value">{value}</div>
      {note && <div className="stats__tile-note">{note}</div>}
    </div>
  )

  const hovered = hover !== null ? series[hover] : null
  const heatCell = year && heatHover ? year.weeks.flat().find((c) => c.key === heatHover) : undefined
  const views: Array<[ChartView, string]> = [
    ['month', t('stats.viewMonth')],
    ...(only ? [] : [['year', t('stats.viewYear')] as [ChartView, string]]),
    ['table', t('stats.showTable')]
  ]
  // Weekday names for the rows of the year map: Mon, Wed and Fri are labelled.
  const weekdayLabel = (row: number): string =>
    (firstDay === 1 ? row % 2 === 0 && row < 6 : row % 2 === 1) ? weekdayFmt.format(new Date(2024, 0, 7 + ((row + firstDay) % 7))) : ''

  const chapters = (
    <section className="stats__section">
      <div className="stats__section-head">
        <h3 className="stats__subtitle">{t(chars ? 'stats.charsPerChapter' : 'stats.perChapter')}</h3>
        <select
          className="stats__select"
          value={sort}
          aria-label={t('stats.sortLabel')}
          title={t('stats.sortLabel')}
          onChange={(e) => isChapterSort(e.target.value) && setSort(e.target.value)}
        >
          {CHAPTER_SORTS.map((s) => (
            <option key={s} value={s}>
              {t(SORT_LABELS[s])}
            </option>
          ))}
        </select>
      </div>
      <table className="stats__table stats__table--docs">
        <thead>
          <tr>
            <th>{t('stats.colChapter')}</th>
            {only ? <th className="stats__num">{t('stats.colChars')}</th> : <th aria-hidden="true" />}
            {only && <th className="stats__num">{t('stats.colWords')}</th>}
            <th className="stats__num">{t('stats.colToday')}</th>
            {only && <th className="stats__num">{t('stats.colWeek')}</th>}
            {only && <th className="stats__num">{t('stats.colMonth')}</th>}
            {!only && <th className="stats__num">{t(chars ? 'stats.colChars' : 'stats.colWords')}</th>}
            <th className="stats__edited">{t('stats.colEdited')}</th>
          </tr>
        </thead>
        <tbody>
          {chapterList.map((r, index) => {
            const open = r.id === activeDocId
            const indent = { paddingLeft: `${6 + r.depth * 16}px` }
            if (r.kind === 'folder') {
              const fa = folderActivity(index)
              return (
                <tr key={r.id} className="stats__folder-row">
                  <td className="stats__doc-title" style={indent} colSpan={2}>
                    <span className="stats__doc-name">
                      <Icon name="folder" size={14} className="stats__doc-icon" />
                      <span className="stats__doc-text">{r.title}</span>
                    </span>
                  </td>
                  <td className="stats__num stats__today is-up">
                    {fa.added > 0 ? `+${nf.format(fa.added)}` : ''}
                  </td>
                  <td className="stats__num">{nf.format(r.words)}</td>
                  <td className="stats__edited">{edited(fa.last)}</td>
                </tr>
              )
            }
            const tc = addedCell(docDay(activity[r.id], todayDate))
            const own = only ? daysOfDocs(activity, [r.id]) : {}
            const written = (kind: 'week' | 'month'): JSX.Element => {
              const { words, removed } = periodSummary(own, kind, todayDate, firstDay)
              const c = addedCell({ added: words, removed })
              return <td className={`stats__num ${c.cls}`}>{c.text}</td>
            }
            return (
              <tr key={r.id} className={open ? 'is-current' : undefined}>
                <td
                  className="stats__doc-title"
                  style={indent}
                  title={r.path ? `${r.path} / ${r.title}` : r.title}
                >
                  <span className="stats__doc-name">
                    <Icon name="file" size={14} className="stats__doc-icon" />
                    <span className="stats__doc-text">{r.title}</span>
                    {r.path && <span className="stats__doc-path">{r.path}</span>}
                    {open && <span className="stats__doc-open">{t('stats.openNow')}</span>}
                  </span>
                </td>
                {only && <td className="stats__num">{nf.format(perDoc[r.id]?.chars ?? 0)}</td>}
                {only && <td className="stats__num">{nf.format(perDoc[r.id]?.words ?? 0)}</td>}
                {!only && (
                  <td className="stats__doc-bar">
                    {/* A bar of a pixel or two reads as a stray mark: none at all. */}
                    {r.words / maxDocWords >= MIN_BAR && (
                      <span style={{ width: `${(r.words / maxDocWords) * 100}%` }} />
                    )}
                  </td>
                )}
                <td className={`stats__num ${tc.cls}`}>{tc.text}</td>
                {only && written('week')}
                {only && written('month')}
                {!only && <td className="stats__num">{nf.format(r.words)}</td>}
                <td className="stats__edited">{edited(activity[r.id]?.last)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {emptyTotal > 0 && (
        <button type="button" className="stats__empty-toggle" onClick={() => setShowEmpty((v) => !v)}>
          <Icon name={showEmpty ? 'chevronUp' : 'chevronDown'} size={12} />
          {showEmpty ? t('stats.hideEmpty') : t('stats.showEmpty', { n: emptyTotal })}
        </button>
      )}
      {Object.keys(activity).length === 0 && <p className="stats__note">{t('stats.docHistoryNote')}</p>}
    </section>
  )

  return (
    <div className="modal__backdrop" onMouseDown={onClose}>
      <div
        className="stats"
        role="dialog"
        aria-modal="true"
        aria-label={t('stats.title')}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="stats__head">
          <h2 className="stats__title">{t('stats.title')}</h2>
          <div className="stats__segmented stats__unit" role="group">
            {(['words', 'chars'] as const).map((u) => (
              <button
                key={u}
                type="button"
                className={unit === u ? 'is-active' : undefined}
                aria-pressed={unit === u}
                onClick={() => setUnit(u)}
              >
                {t(u === 'words' ? 'stats.unitWords' : 'stats.unitChars')}
              </button>
            ))}
          </div>
          <button type="button" className="stats__close" onClick={onClose} aria-label={t('common.close')}>
            <Icon name="x" />
          </button>
        </div>

        {!report ? (
          <div className="stats__loading" />
        ) : (
          <div className="stats__body">
            <div className="stats__tiles">
              {tile(
                chars
                  ? t(only ? 'stats.colChars' : 'stats.charsTotal')
                  : t(only ? 'stats.colWords' : 'stats.words'),
                nf.format(totals[unit]),
                t('stats.chapters', { n: docs.length })
              )}
              {tile(
                t('stats.sheets'),
                (totals[sheet.of] / sheet.n).toLocaleString(locale, { maximumFractionDigits: sheet.n < 10_000 ? 0 : 1 }),
                chars
                  ? t('editor.words', { n: nf.format(totals.words) })
                  : t('stats.chars', { n: nf.format(totals.chars) })
              )}
              {tile(
                t('stats.today'),
                nf.format(today.added),
                today.removed > 0 ? t('stats.removed', { n: nf.format(today.removed) }) : undefined
              )}
              {!only && tile(t('stats.streak'), nf.format(streak(days)), t('stats.streakNote'))}
              {!only && tile(t('stats.average'), nf.format(avg), t(chars ? 'stats.averageNoteChars' : 'stats.averageNote', { n: DAYS }))}
              {!only &&
                tile(
                  t('stats.time'),
                  hours(minutes),
                  t('stats.readingTime', { time: hours(Math.round(totals.words / READING_WPM)) })
                )}
            </div>

            {/* Picked chapters: each of them is what was asked about. */}
            {only && chapters}

            <section className="stats__section">
              <h3 className="stats__subtitle">{t('stats.summaryTitle')}</h3>
              <div className="stats__periods">
                <PeriodCard
                  title={t('stats.thisWeek')}
                  summary={week}
                  unitLabel={t(chars ? 'stats.periodChars' : 'stats.periodWords')}
                  previousLabel={t('stats.lastWeek')}
                  withTime={!only}
                  nf={nf}
                  df={df}
                  hours={hours}
                  t={t}
                />
                <PeriodCard
                  title={t('stats.thisMonth')}
                  summary={month}
                  unitLabel={t(chars ? 'stats.periodChars' : 'stats.periodWords')}
                  previousLabel={t('stats.lastMonth')}
                  withTime={!only}
                  nf={nf}
                  df={df}
                  hours={hours}
                  t={t}
                />
              </div>
            </section>

            <section className="stats__section">
              <div className="stats__section-head">
                <h3 className="stats__subtitle">
                  {view === 'year'
                    ? t(chars ? 'stats.yearTitleChars' : 'stats.yearTitle')
                    : t(chars ? 'stats.chartTitleChars' : 'stats.chartTitle', { n: DAYS })}
                </h3>
                <div className="stats__segmented" role="group">
                  {views.map(([v, label]) => (
                    <button
                      key={v}
                      type="button"
                      className={view === v ? 'is-active' : undefined}
                      aria-pressed={view === v}
                      onClick={() => setView(v)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {view === 'table' ? (
                <table className="stats__table">
                  <thead>
                    <tr>
                      <th>{t('stats.colDate')}</th>
                      <th>{t('stats.colAdded')}</th>
                      <th>{t('stats.colRemoved')}</th>
                      {!only && <th>{t('stats.colTime')}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {[...series].reverse().map((s) => (
                      <tr key={s.key}>
                        <td>{df.format(s.date)}</td>
                        <td>{nf.format(s.day.added)}</td>
                        <td>{nf.format(s.day.removed)}</td>
                        {!only && <td>{s.day.minutes > 0 ? hours(s.day.minutes) : '—'}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : year ? (
                <div className="stats__year">
                  <div className="stats__year-months">
                    {year.months.map((m) => (
                      <span key={m.col} style={{ gridColumn: m.col + 1 }}>
                        {monthFmt.format(m.date)}
                      </span>
                    ))}
                  </div>
                  <div className="stats__year-days">
                    {Array.from({ length: 7 }, (_, row) => (
                      <span key={row}>{weekdayLabel(row)}</span>
                    ))}
                  </div>
                  <div className="stats__year-grid" onMouseLeave={() => setHeatHover(null)}>
                    {year.weeks.map((w) =>
                      w.map((c) =>
                        c.future ? (
                          <span key={c.key} className="stats__heat is-future" />
                        ) : (
                          <span
                            key={c.key}
                            className={`stats__heat l${c.level}${heatHover === c.key ? ' is-hover' : ''}`}
                            onMouseEnter={() => setHeatHover(c.key)}
                          />
                        )
                      )
                    )}
                  </div>
                  <div className="stats__year-foot">
                    <span className="stats__year-caption">
                      {heatCell
                        ? `${dfYear.format(heatCell.date)}: ${addedText(heatCell.added)}`
                        : t(chars ? 'stats.yearSummaryChars' : 'stats.yearSummary', {
                            words: nf.format(year.total),
                            days: year.activeDays
                          })}
                    </span>
                    <span className="stats__legend" aria-hidden="true">
                      {t('stats.less')}
                      {[0, 1, 2, 3, 4].map((l) => (
                        <span key={l} className={`stats__heat l${l}`} />
                      ))}
                      {t('stats.more')}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="stats__chart">
                  <div className="stats__axis">
                    <span>{nf.format(max === 1 && active.length === 0 ? 0 : max)}</span>
                    <span>0</span>
                  </div>
                  <div className="stats__plot" onMouseLeave={() => setHover(null)}>
                    {series.map((s, i) => (
                      <div
                        key={s.key}
                        className={`stats__col${hover === i ? ' is-hover' : ''}`}
                        tabIndex={0}
                        aria-label={`${df.format(s.date)}: ${addedText(s.day.added)}`}
                        onMouseEnter={() => setHover(i)}
                        onFocus={() => setHover(i)}
                        onBlur={() => setHover(null)}
                      >
                        {s.day.added > 0 && (
                          <div className="stats__bar" style={{ height: `${(s.day.added / max) * 100}%` }} />
                        )}
                      </div>
                    ))}
                    {hovered && hover !== null && (
                      <div
                        className="stats__tip"
                        style={{
                          left: `${((hover + 0.5) / DAYS) * 100}%`,
                          transform: `translateX(${hover < 4 ? '-10%' : hover > DAYS - 5 ? '-90%' : '-50%'})`
                        }}
                      >
                        <div className="stats__tip-date">{df.format(hovered.date)}</div>
                        <div>{addedText(hovered.day.added)}</div>
                        {hovered.day.removed > 0 && (
                          <div>{t('stats.removed', { n: nf.format(hovered.day.removed) })}</div>
                        )}
                        {hovered.day.minutes > 0 && <div>{hours(hovered.day.minutes)}</div>}
                      </div>
                    )}
                  </div>
                  <div className="stats__xaxis">
                    <span>{df.format(series[0].date)}</span>
                    <span>{df.format(series[Math.floor(DAYS / 2)].date)}</span>
                    <span>{t('stats.todayShort')}</span>
                  </div>
                </div>
              )}
              {estimated && <p className="stats__note">{t('stats.charsEstimated')}</p>}
              {Object.keys(days).length === 0 && <p className="stats__note">{t('stats.noHistory')}</p>}
            </section>

            {!only && chapters}
          </div>
        )}
      </div>
    </div>
  )
}
