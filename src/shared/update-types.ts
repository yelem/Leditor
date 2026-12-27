import type { VersionNotes } from './whats-new'

/** Auto-update status pushed from main to the renderer (main → renderer). */
export type UpdateStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'available'; version: string }
  | { state: 'not-available' }
  /** macOS: there is a new version, and the user decides whether to get it. */
  | { state: 'found'; version: string; notes: VersionNotes[] }
  | { state: 'downloading'; percent: number }
  /**
   * `notes`: what is new since the installed version; empty when unknown.
   * `byHand`: the user puts the new version in place (macOS).
   */
  | { state: 'downloaded'; version: string; notes: VersionNotes[]; byHand?: boolean }
  /** `page`: the download failed, and this is where to get the update instead. */
  | { state: 'error'; message: string; page?: string }
