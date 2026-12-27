import type { VersionNotes } from './whats-new'

/** Auto-update status pushed from main to the renderer (main → renderer). */
export type UpdateStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'available'; version: string }
  | { state: 'not-available' }
  | { state: 'downloading'; percent: number }
  /** `notes`: what is new since the installed version; empty when unknown. */
  | { state: 'downloaded'; version: string; notes: VersionNotes[] }
  | { state: 'error'; message: string }
