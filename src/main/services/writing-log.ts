/**
 * Daily writing log of a project (<project>/stats.json).
 *
 * Every chapter save reports how its word and character counts changed; what
 * the day added and removed accumulates, and each minute with a save counts as a minute of
 * writing. Only saves of the text count — duplicating, restoring from trash or
 * a backup is not writing. Each chapter also keeps when it was last written
 * in and its recent days, for the per-chapter list.
 */

import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { ProjectStats } from '@shared/project-types'
import type { DocActivity, DocDay, WritingDay, WritingLog } from '@shared/stats-types'
import { writeInProject } from './storage'
import { withLock } from './lock'

const logPath = (projectPath: string): string => join(projectPath, 'stats.json')

/** Last minute (epoch minutes) a save was counted in, per project. */
const lastMinute = new Map<string, number>()
/** Last minute a chapter's activity was written, per project and chapter. */
const lastDocMinute = new Map<string, number>()

/** Days of per-chapter history kept (the whole-project days are kept forever). */
export const DOC_DAYS_KEPT = 120

function localDay(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0
}

/** Characters of a day; a day recorded without them stays without. */
function charsOf(raw: Partial<DocDay>): Pick<DocDay, 'addedChars' | 'removedChars'> {
  if (raw.addedChars === undefined && raw.removedChars === undefined) return {}
  return { addedChars: count(raw.addedChars), removedChars: count(raw.removedChars) }
}

/** Add a save's changes to a day. */
function addTo(day: DocDay, before: ProjectStats, after: ProjectStats): void {
  if (day.addedChars === undefined) {
    // The day began before characters were counted: its words so far are taken at the chapter's average.
    const perWord = after.words > 0 ? after.chars / after.words : 0
    day.addedChars = Math.round(day.added * perWord)
    day.removedChars = Math.round(day.removed * perWord)
  }
  day.added += Math.max(0, after.words - before.words)
  day.removed += Math.max(0, before.words - after.words)
  day.addedChars += Math.max(0, after.chars - before.chars)
  day.removedChars = (day.removedChars ?? 0) + Math.max(0, before.chars - after.chars)
}

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/

function readDocs(raw: unknown): Record<string, DocActivity> {
  const docs: Record<string, DocActivity> = {}
  if (!raw || typeof raw !== 'object') return docs
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    const v = value as { last?: unknown; days?: unknown } | null
    if (!v || typeof v !== 'object' || typeof v.last !== 'string' || Number.isNaN(Date.parse(v.last))) continue
    const days: Record<string, DocDay> = {}
    if (v.days && typeof v.days === 'object') {
      for (const [key, d] of Object.entries(v.days as Record<string, Partial<DocDay>>)) {
        if (!DAY_KEY.test(key) || !d || typeof d !== 'object') continue
        days[key] = { added: count(d.added), removed: count(d.removed), ...charsOf(d) }
      }
    }
    docs[id] = { last: v.last, days }
  }
  return docs
}

/** Keep only the last DOC_DAYS_KEPT days of a chapter's history. */
function pruneDocDays(days: Record<string, DocDay>, now: Date): void {
  const oldest = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (DOC_DAYS_KEPT - 1)))
  for (const key of Object.keys(days)) if (key < oldest) delete days[key]
}

/** Read the log; a missing or damaged file is an empty log. */
export async function readWritingLog(projectPath: string): Promise<WritingLog> {
  const empty: WritingLog = { version: 1, days: {}, docs: {} }
  let raw: unknown
  try {
    raw = JSON.parse(await fs.readFile(logPath(projectPath), 'utf8'))
  } catch {
    return empty
  }
  const daysIn = (raw as { days?: unknown })?.days
  if (!daysIn || typeof daysIn !== 'object') return empty
  const days: Record<string, WritingDay> = {}
  for (const [key, value] of Object.entries(daysIn as Record<string, Partial<WritingDay>>)) {
    if (!DAY_KEY.test(key) || !value || typeof value !== 'object') continue
    days[key] = {
      added: count(value.added),
      removed: count(value.removed),
      minutes: count(value.minutes),
      ...charsOf(value)
    }
  }
  return { version: 1, days, docs: readDocs((raw as { docs?: unknown }).docs) }
}

/** Record a save of chapter `docId` that changed its counts from `before` to `after`. */
export async function recordSave(
  projectPath: string,
  docId: string,
  before: ProjectStats,
  after: ProjectStats,
  now: Date = new Date()
): Promise<void> {
  const minute = Math.floor(now.getTime() / 60_000)
  const docKey = `${projectPath}\u0000${docId}`
  const newMinute = lastMinute.get(projectPath) !== minute
  const newDocMinute = lastDocMinute.get(docKey) !== minute
  const changed = before.words !== after.words || before.chars !== after.chars
  // Nothing to write: same counts, and this minute was already counted.
  if (!changed && !newMinute && !newDocMinute) return
  await withLock(`${projectPath}\u0000stats`, async () => {
    const log = await readWritingLog(projectPath)
    const key = localDay(now)
    const day = log.days[key] ?? { added: 0, removed: 0, minutes: 0 }
    addTo(day, before, after)
    if (newMinute) day.minutes += 1
    log.days[key] = day

    const docs = log.docs ?? {}
    const doc = docs[docId] ?? { last: '', days: {} }
    // To the minute: the list shows "5 min ago", not seconds.
    doc.last = new Date(minute * 60_000).toISOString()
    if (changed) {
      const dd = doc.days[key] ?? { added: 0, removed: 0 }
      addTo(dd, before, after)
      doc.days[key] = dd
    }
    pruneDocDays(doc.days, now)
    docs[docId] = doc
    log.docs = docs

    lastMinute.set(projectPath, minute)
    lastDocMinute.set(docKey, minute)
    await writeInProject(projectPath, logPath(projectPath), log)
  })
}
