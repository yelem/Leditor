/** Writing statistics of a project. */

import type { ProjectStats } from './project-types'

/** What was written on one calendar day (local time). */
export interface WritingDay {
  /** Words added across all saves of the day. */
  added: number
  /** Words removed across all saves of the day. */
  removed: number
  /** Minutes in which at least one save happened (≈ time spent writing). */
  minutes: number
}

/** Contents of <project>/stats.json. */
export interface WritingLog {
  version: 1
  /** 'YYYY-MM-DD' → that day's totals. */
  days: Record<string, WritingDay>
}

/** Everything the statistics dialog shows. */
export interface ProjectStatsReport {
  /** Per-chapter words/characters (chapters in the tree only). */
  perDoc: Record<string, ProjectStats>
  days: Record<string, WritingDay>
}
