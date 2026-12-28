/**
 * Pure calculations behind the statistics dialog: week and month summaries,
 * the year heat map and the order of the per-chapter list. No I/O, no DOM.
 */

import type { DocActivity, DocDay, WritingDay } from './stats-types'

/** First day of the week: 0 — Sunday, 1 — Monday. */
export type FirstDay = 0 | 1

export const EMPTY_DAY: WritingDay = { added: 0, removed: 0, minutes: 0 }
const EMPTY_DOC_DAY: DocDay = { added: 0, removed: 0 }

/** What the statistics are counted in. */
export type StatsUnit = 'words' | 'chars'

/**
 * Days with their changes in the chosen unit. Days recorded before characters
 * were counted get an estimate: their words by `charsPerWord`.
 */
export function daysIn<T extends DocDay>(days: Record<string, T>, unit: StatsUnit, charsPerWord: number): Record<string, T> {
  if (unit === 'words') return days
  const out: Record<string, T> = {}
  for (const [key, d] of Object.entries(days)) {
    out[key] = {
      ...d,
      added: d.addedChars ?? Math.round(d.added * charsPerWord),
      removed: d.removedChars ?? Math.round(d.removed * charsPerWord)
    }
  }
  return out
}

/** Whether some day since `from` ('YYYY-MM-DD') has its words counted but not its characters. */
export function charsEstimated(days: Record<string, DocDay>, from: string): boolean {
  return Object.entries(days).some(
    ([key, d]) => key >= from && d.addedChars === undefined && (d.added > 0 || d.removed > 0)
  )
}

/** 'YYYY-MM-DD' of a local date. */
export function dayKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** Local midnight `n` days after `date` (negative: before). */
export function addDays(date: Date, n: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + n)
}

/** Local midnight of the first day of the week that holds `date`. */
export function weekStart(date: Date, firstDay: FirstDay): Date {
  const back = (date.getDay() - firstDay + 7) % 7
  return addDays(date, -back)
}

/** What was written in a week or a month. */
export interface PeriodSummary {
  /** Words added (or characters: whatever the days are counted in). */
  words: number
  removed: number
  minutes: number
  /** Days with new text so far. */
  activeDays: number
  /** Days of the period up to today, today included. */
  elapsedDays: number
  /** Best day so far (most words added); null if nothing was written. */
  best: { date: Date; added: number } | null
  /** Words added in the whole previous period. */
  previous: number
}

function sumAdded(days: Record<string, WritingDay>, from: Date, count: number): number {
  let n = 0
  for (let i = 0; i < count; i++) n += days[dayKey(addDays(from, i))]?.added ?? 0
  return n
}

/** This week's or this month's writing, up to and including `today`. */
export function periodSummary(
  days: Record<string, WritingDay>,
  kind: 'week' | 'month',
  today: Date,
  firstDay: FirstDay
): PeriodSummary {
  const start = kind === 'week' ? weekStart(today, firstDay) : new Date(today.getFullYear(), today.getMonth(), 1)
  const elapsedDays = Math.round((addDays(today, 0).getTime() - start.getTime()) / 86_400_000) + 1
  let words = 0
  let removed = 0
  let minutes = 0
  let activeDays = 0
  let best: PeriodSummary['best'] = null
  for (let i = 0; i < elapsedDays; i++) {
    const date = addDays(start, i)
    const day = days[dayKey(date)] ?? EMPTY_DAY
    words += day.added
    removed += day.removed
    minutes += day.minutes
    if (day.added > 0) {
      activeDays++
      if (!best || day.added > best.added) best = { date, added: day.added }
    }
  }
  let previous: number
  if (kind === 'week') previous = sumAdded(days, addDays(start, -7), 7)
  else {
    const prevStart = new Date(start.getFullYear(), start.getMonth() - 1, 1)
    const prevLength = Math.round((start.getTime() - prevStart.getTime()) / 86_400_000)
    previous = sumAdded(days, prevStart, prevLength)
  }
  return { words, removed, minutes, activeDays, elapsedDays, best, previous }
}

/** One day of the year heat map. */
export interface HeatCell {
  key: string
  date: Date
  added: number
  /** 0 — nothing written, 1…4 — quartiles of the days with writing. */
  level: 0 | 1 | 2 | 3 | 4
  /** After today: drawn as an empty slot. */
  future: boolean
}

export interface YearGrid {
  /** Columns, oldest first; each holds the 7 days of one week. */
  weeks: HeatCell[][]
  /** Words added over the shown days. */
  total: number
  activeDays: number
  /** Columns where a month begins, for the labels over the map. */
  months: Array<{ col: number; date: Date }>
}

/** Weeks shown in the heat map: this one and the 52 before it. */
export const YEAR_WEEKS = 53

/** The last 53 weeks as a heat map, today in the last column. */
export function yearGrid(days: Record<string, WritingDay>, today: Date, firstDay: FirstDay): YearGrid {
  const start = addDays(weekStart(today, firstDay), -(YEAR_WEEKS - 1) * 7)
  const todayKey = dayKey(today)
  const cells: HeatCell[] = []
  for (let i = 0; i < YEAR_WEEKS * 7; i++) {
    const date = addDays(start, i)
    const key = dayKey(date)
    const future = key > todayKey
    cells.push({ key, date, added: future ? 0 : (days[key]?.added ?? 0), level: 0, future })
  }
  // Quartiles of the days with writing: a single huge day must not wash out
  // every other one, as a scale from zero to the maximum would.
  const values = cells.filter((c) => c.added > 0).map((c) => c.added).sort((a, b) => a - b)
  const q = (p: number): number => values[Math.min(values.length - 1, Math.floor(p * values.length))] ?? 0
  const [q1, q2, q3] = [q(0.25), q(0.5), q(0.75)]
  for (const c of cells) {
    if (c.added <= 0) continue
    c.level = c.added <= q1 ? 1 : c.added <= q2 ? 2 : c.added <= q3 ? 3 : 4
  }
  const weeks: HeatCell[][] = []
  for (let w = 0; w < YEAR_WEEKS; w++) weeks.push(cells.slice(w * 7, w * 7 + 7))
  const months: YearGrid['months'] = []
  weeks.forEach((week, col) => {
    const first = week.find((c) => c.date.getDate() === 1 && !c.future)
    // A label needs about three columns; the first, partial month gives way.
    if (first && (months.length === 0 || col - months[months.length - 1].col >= 3)) {
      months.push({ col, date: first.date })
    }
  })
  return { weeks, total: values.reduce((a, b) => a + b, 0), activeDays: values.length, months }
}

/** How the per-chapter list is ordered. */
export type ChapterSort = 'recent' | 'tree' | 'words'
export const CHAPTER_SORTS: ChapterSort[] = ['recent', 'tree', 'words']

export function isChapterSort(value: unknown): value is ChapterSort {
  return typeof value === 'string' && (CHAPTER_SORTS as string[]).includes(value)
}

/** A chapter's changes on `date`. */
export function docDay(activity: DocActivity | undefined, date: Date): DocDay {
  return activity?.days[dayKey(date)] ?? EMPTY_DOC_DAY
}

/**
 * Chapters in the chosen order. 'tree' keeps the given (tree) order; the
 * others are stable, so equal chapters keep their tree order. Chapters never
 * written in since the history began go after the others under 'recent'.
 */
export function sortChapters<T extends { id: string; words: number }>(
  rows: T[],
  sort: ChapterSort,
  activity: Record<string, DocActivity>
): T[] {
  if (sort === 'tree') return rows
  const last = (id: string): number => {
    const t = activity[id] ? Date.parse(activity[id].last) : NaN
    return Number.isNaN(t) ? -Infinity : t
  }
  const indexed = rows.map((row, i) => ({ row, i }))
  const by =
    sort === 'recent' ? (a: T, b: T): number => last(b.id) - last(a.id) : (a: T, b: T): number => b.words - a.words
  return indexed
    .sort((a, b) => {
      const d = by(a.row, b.row)
      // -Infinity - -Infinity is NaN: chapters without a date are equal.
      return (Number.isNaN(d) ? 0 : d) || a.i - b.i
    })
    .map((x) => x.row)
}

/** What was written in some chapters, day by day. The time is not known per chapter. */
export function daysOfDocs(activity: Record<string, DocActivity>, ids: string[]): Record<string, WritingDay> {
  const out: Record<string, WritingDay> = {}
  for (const id of ids) {
    for (const [key, d] of Object.entries(activity[id]?.days ?? {})) {
      const day = (out[key] ??= { ...EMPTY_DAY })
      day.added += d.added
      day.removed += d.removed
    }
  }
  return out
}
