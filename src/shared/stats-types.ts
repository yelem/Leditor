/** Writing statistics of a project. */

import type { ProjectStats } from './project-types'

/** What was written on one calendar day (local time). */
export interface WritingDay {
  /** Words added across all saves of the day. */
  added: number
  /** Words removed across all saves of the day. */
  removed: number
  /** The same in characters. Not in the days recorded before 1.0.46. */
  addedChars?: number
  removedChars?: number
  /** Minutes in which at least one save happened (≈ time spent writing). */
  minutes: number
}

/** What was written in one chapter on one day. */
export interface DocDay {
  added: number
  removed: number
  addedChars?: number
  removedChars?: number
}

/** Writing activity of one chapter. */
export interface DocActivity {
  /** When the chapter's text was last saved (ISO, to the minute). */
  last: string
  /** 'YYYY-MM-DD' → that day's changes; only recent days are kept. */
  days: Record<string, DocDay>
}

/** Contents of <project>/stats.json. */
export interface WritingLog {
  version: 1
  /** 'YYYY-MM-DD' → that day's totals. */
  days: Record<string, WritingDay>
  /**
   * Chapter id → its activity. Optional: logs written before it existed have
   * none, and the per-chapter history starts with the first save after.
   */
  docs?: Record<string, DocActivity>
}

/** Everything the statistics dialog shows. */
export interface ProjectStatsReport {
  /** Per-chapter words/characters (chapters in the tree only). */
  perDoc: Record<string, ProjectStats>
  days: Record<string, WritingDay>
  /** Activity of the chapters in the tree (others are left out). */
  docs: Record<string, DocActivity>
}
