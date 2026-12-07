/**
 * Daily writing log of a project (<project>/stats.json).
 *
 * Every chapter save reports how its word count changed; the day's added and
 * removed words accumulate, and each minute with a save counts as a minute of
 * writing. Only saves of the text count — duplicating, restoring from trash or
 * a backup is not writing.
 */

import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { WritingDay, WritingLog } from '@shared/stats-types'
import { atomicWriteJson } from './storage'
import { withLock } from './lock'

const logPath = (projectPath: string): string => join(projectPath, 'stats.json')

/** Last minute (epoch minutes) a save was counted in, per project. */
const lastMinute = new Map<string, number>()

function localDay(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0
}

/** Read the log; a missing or damaged file is an empty log. */
export async function readWritingLog(projectPath: string): Promise<WritingLog> {
  const empty: WritingLog = { version: 1, days: {} }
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
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !value || typeof value !== 'object') continue
    days[key] = { added: count(value.added), removed: count(value.removed), minutes: count(value.minutes) }
  }
  return { version: 1, days }
}

/** Record a chapter save that changed its word count from `before` to `after`. */
export async function recordSave(projectPath: string, before: number, after: number): Promise<void> {
  const now = new Date()
  const minute = Math.floor(now.getTime() / 60_000)
  const newMinute = lastMinute.get(projectPath) !== minute
  if (before === after && !newMinute) return
  await withLock(`${projectPath}\u0000stats`, async () => {
    const log = await readWritingLog(projectPath)
    const key = localDay(now)
    const day = log.days[key] ?? { added: 0, removed: 0, minutes: 0 }
    if (after > before) day.added += after - before
    else day.removed += before - after
    if (newMinute) day.minutes += 1
    log.days[key] = day
    lastMinute.set(projectPath, minute)
    await atomicWriteJson(logPath(projectPath), log)
  })
}
