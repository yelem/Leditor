import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  charsEstimated,
  dayKey,
  daysIn,
  daysOfDocs,
  addDays,
  periodSummary,
  sortChapters,
  weekStart,
  yearGrid,
  YEAR_WEEKS
} from '../../src/shared/stats-model'
import { readWritingLog, recordSave, DOC_DAYS_KEPT } from '../../src/main/services/writing-log'
import type { ProjectStats } from '../../src/shared/project-types'
import type { DocActivity, WritingDay } from '../../src/shared/stats-types'

/** Counts of a text whose words are five letters and a space. */
const n = (words: number): ProjectStats => ({ words, chars: words * 6 })
const day = (added: number, minutes = 0): WritingDay => ({ added, removed: 0, minutes })

test('weekStart: Monday-first and Sunday-first weeks', () => {
  const wed = new Date(2026, 11, 16) // Wednesday
  assert.equal(dayKey(weekStart(wed, 1)), '2026-12-14')
  assert.equal(dayKey(weekStart(wed, 0)), '2026-12-13')
  const sun = new Date(2026, 11, 20)
  assert.equal(dayKey(weekStart(sun, 1)), '2026-12-14')
  assert.equal(dayKey(weekStart(sun, 0)), '2026-12-20')
})

test('periodSummary: week totals, best day, previous week', () => {
  const today = new Date(2026, 11, 17) // Thursday
  const days = {
    '2026-12-14': day(300, 30),
    '2026-12-16': day(900, 60),
    '2026-12-17': day(100, 10),
    '2026-12-18': day(5000), // the future: not counted
    '2026-12-08': day(250),
    '2026-12-13': day(50) // last Sunday: previous week
  }
  const w = periodSummary(days, 'week', today, 1)
  assert.equal(w.words, 1300)
  assert.equal(w.minutes, 100)
  assert.equal(w.activeDays, 3)
  assert.equal(w.elapsedDays, 4)
  assert.equal(dayKey(w.best!.date), '2026-12-16')
  assert.equal(w.previous, 300)
})

test('periodSummary: month, previous month in full', () => {
  const today = new Date(2026, 2, 3)
  const days = { '2026-03-01': day(10), '2026-02-01': day(5), '2026-02-28': day(7), '2026-01-31': day(99) }
  const m = periodSummary(days, 'month', today, 1)
  assert.equal(m.words, 10)
  assert.equal(m.elapsedDays, 3)
  assert.equal(m.previous, 12)
  const empty = periodSummary({}, 'month', today, 1)
  assert.equal(empty.best, null)
})

test('yearGrid: 53 weeks, today in the last column, quartile levels', () => {
  const today = new Date(2026, 11, 17)
  const days: Record<string, WritingDay> = {}
  for (let i = 0; i < 8; i++) days[dayKey(addDays(today, -i))] = day((i + 1) * 100)
  days[dayKey(addDays(today, -400))] = day(10_000) // outside the map
  const g = yearGrid(days, today, 1)
  assert.equal(g.weeks.length, YEAR_WEEKS)
  assert.ok(g.weeks.every((w) => w.length === 7))
  const cells = g.weeks.flat()
  const t = cells.find((c) => c.key === dayKey(today))!
  assert.ok(g.weeks[YEAR_WEEKS - 1].includes(t))
  assert.equal(cells.filter((c) => c.future).length, 3) // Fri, Sat, Sun
  assert.equal(g.activeDays, 8)
  assert.equal(g.total, 3600)
  assert.equal(t.level, 1) // 100: the smallest
  assert.equal(cells.find((c) => c.key === dayKey(addDays(today, -7)))!.level, 4)
  assert.ok(g.months.length >= 11 && g.months.length <= 13)
})

test('sortChapters: recent first, then the rest in tree order; longest first', () => {
  const rows = [
    { id: 'a', title: 'Глава 10', words: 50 },
    { id: 'b', title: 'Глава 2', words: 500 },
    { id: 'c', title: 'Глава 1', words: 200 },
    { id: 'd', title: 'Пролог', words: 0 }
  ]
  const act: Record<string, DocActivity> = {
    c: { last: '2026-12-17T10:00:00.000Z', days: { '2026-12-17': { added: 40, removed: 0 } } },
    a: { last: '2026-12-17T12:00:00.000Z', days: { '2026-12-12': { added: 900, removed: 0 } } }
  }
  const ids = (sort: Parameters<typeof sortChapters>[1]): string =>
    sortChapters(rows, sort, act).map((r) => r.id).join('')
  assert.equal(ids('recent'), 'acbd')
  assert.equal(ids('tree'), 'abcd')
  assert.equal(ids('words'), 'bcad')
})

test('recordSave: per-chapter activity, old logs and pruning', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leditor-stats-'))
  fs.writeFileSync(path.join(dir, 'project.json'), '{}')
  try {
    // A log from before per-chapter history: read without docs, kept intact.
    fs.writeFileSync(path.join(dir, 'stats.json'), JSON.stringify({ version: 1, days: { '2026-01-01': day(5) } }))
    const old = await readWritingLog(dir)
    assert.deepEqual(old.docs, {})

    const t0 = new Date(2026, 11, 17, 10, 0, 30)
    await recordSave(dir, 'ch1', n(100), n(160), t0)
    await recordSave(dir, 'ch1', n(160), n(150), new Date(2026, 11, 17, 10, 0, 50)) // same minute, count changed
    await recordSave(dir, 'ch2', n(10), n(10), new Date(2026, 11, 17, 10, 5, 0)) // text edit, same count
    const log = await readWritingLog(dir)
    assert.equal(log.days['2026-01-01'].added, 5)
    assert.deepEqual(log.days['2026-12-17'], { added: 60, removed: 10, minutes: 2, addedChars: 360, removedChars: 60 })
    assert.deepEqual(log.docs!.ch1.days['2026-12-17'], { added: 60, removed: 10, addedChars: 360, removedChars: 60 })
    assert.equal(log.docs!.ch1.last, new Date(2026, 11, 17, 10, 0).toISOString())
    assert.deepEqual(log.docs!.ch2.days, {})
    assert.equal(log.docs!.ch2.last, new Date(2026, 11, 17, 10, 5).toISOString())

    // Days older than the kept window are dropped from the chapter.
    const later = addDays(new Date(2026, 11, 17), DOC_DAYS_KEPT + 5)
    await recordSave(dir, 'ch1', n(150), n(151), new Date(later.getTime() + 3_600_000))
    const pruned = await readWritingLog(dir)
    assert.deepEqual(Object.keys(pruned.docs!.ch1.days), [dayKey(later)])
    // Whole-project days are never pruned.
    assert.ok(pruned.days['2026-12-17'])

    // Damaged entries are skipped, not fatal.
    fs.writeFileSync(
      path.join(dir, 'stats.json'),
      JSON.stringify({ version: 1, days: {}, docs: { x: { last: 'nope' }, y: { last: '2026-12-01T00:00:00Z', days: { bad: 1 } } } })
    )
    const damaged = await readWritingLog(dir)
    assert.deepEqual(Object.keys(damaged.docs!), ['y'])
    assert.deepEqual(damaged.docs!.y.days, {})
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('days of some chapters are added up, others are left out', () => {
  const of = (days: DocActivity['days']): DocActivity => ({ last: '', days })
  const all = {
    a: of({ '2026-12-01': { added: 5, removed: 1 } }),
    b: of({ '2026-12-01': { added: 2, removed: 0 }, '2026-12-02': { added: 7, removed: 3 } }),
    c: of({ '2026-12-01': { added: 100, removed: 0 } })
  }
  assert.deepEqual(daysOfDocs(all, ['a', 'b', 'never written']), {
    '2026-12-01': { added: 7, removed: 1, minutes: 0 },
    '2026-12-02': { added: 7, removed: 3, minutes: 0 }
  })
})

test('characters: counted by saves, estimated for the days before', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leditor-stats-'))
  fs.writeFileSync(path.join(dir, 'project.json'), '{}')
  try {
    const old = { version: 1, days: { '2026-12-16': day(100, 3), '2026-12-17': day(10, 1) }, docs: {} }
    fs.writeFileSync(path.join(dir, 'stats.json'), JSON.stringify(old))
    // A letter more in a word: no new word, one more character.
    await recordSave(dir, 'chars', { words: 100, chars: 500 }, { words: 100, chars: 501 }, new Date(2026, 11, 17, 12, 0))
    await recordSave(dir, 'chars', { words: 100, chars: 501 }, { words: 99, chars: 495 }, new Date(2026, 11, 17, 12, 0, 5))
    const log = await readWritingLog(dir)
    assert.equal(log.days['2026-12-16'].addedChars, undefined)
    // The 10 words of the morning at 5.01 characters, and the one counted.
    assert.deepEqual(log.days['2026-12-17'], { added: 10, removed: 1, minutes: 2, addedChars: 51, removedChars: 6 })
    assert.deepEqual(log.docs!.chars.days['2026-12-17'], { added: 0, removed: 1, addedChars: 1, removedChars: 6 })

    const shown = daysIn(log.days, 'chars', 6)
    assert.equal(shown['2026-12-16'].added, 600)
    assert.equal(shown['2026-12-17'].added, 51)
    assert.equal(daysIn(log.days, 'words', 6), log.days)
    assert.equal(charsEstimated(log.days, '2026-12-01'), true)
    assert.equal(charsEstimated(log.days, '2026-12-17'), false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
