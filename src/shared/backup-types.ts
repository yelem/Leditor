/** Backup types. */

import type { ProjectManifest } from './project-types'

export type BackupReason = 'open' | 'close' | 'interval' | 'manual' | 'pre-restore' | 'outside' | 'replace'

/** One project snapshot (folder backups/<id>/). */
export interface BackupInfo {
  /** Snapshot folder name (sortable timestamp). */
  id: string
  /** ISO creation time. */
  createdAt: string
  /** Why the snapshot was created. */
  reason: BackupReason
  /** Number of documents in the snapshot (for quick overview). */
  documentCount: number
}

/** What a restore led to. */
export interface RestoreResult {
  manifest: ProjectManifest
  /** What is damaged in the copy and was not restored, by title. */
  damaged: string[]
}

/** An earlier text of one chapter, from the copy `id`. */
export interface ChapterVersion {
  id: string
  createdAt: string
  reason: BackupReason
  words: number
}

/** A project that can be brought back from its copies. */
export interface RecoverableProject {
  /** Names it in calls to main. */
  key: string
  title: string
  /** Where it was; '' when not known. */
  projectPath: string
  /** Newest first. */
  copies: BackupInfo[]
  /** Its copies are only in the program's own folder and can be deleted here. */
  removable: boolean
}
