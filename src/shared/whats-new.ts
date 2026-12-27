import { UI_LANGUAGES, type UiLanguage } from './settings-types'

/**
 * What changed, version by version, in every interface language: the list in
 * whats-new.json, newest first. The app carries its own copy, shown after an
 * update; electron-builder also puts the file into latest.yml (releaseInfo),
 * from where the older version reads it before it updates.
 */

export type ChangeKind = 'added' | 'changed' | 'fixed'
export const CHANGE_KINDS: readonly ChangeKind[] = ['added', 'changed', 'fixed']

export type Changes = Partial<Record<ChangeKind, string[]>>
/** A language that is missing is told in English. */
export type VersionNotes = { version: string; en: Changes } & Partial<Record<UiLanguage, Changes>>

/** Below zero when `a` is the older one. */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split('.').map((n) => parseInt(n, 10) || 0))
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0)
  return 0
}

/** Notes from outside, as JSON text. */
export function parseNotes(text: unknown): VersionNotes[] {
  if (typeof text !== 'string') return []
  try {
    return readNotes(JSON.parse(text))
  } catch {
    return []
  }
}

/** Whatever is not in the known form is left out. */
export function readNotes(raw: unknown): VersionNotes[] {
  if (!Array.isArray(raw)) return []
  const notes: VersionNotes[] = []
  for (const item of raw as Array<Record<string, unknown> | null>) {
    if (typeof item?.version !== 'string') continue
    const entry: VersionNotes = { version: item.version, en: {} }
    for (const lang of UI_LANGUAGES) {
      if (!item[lang]) continue
      const from = item[lang] as Record<string, unknown>
      const changes: Changes = {}
      for (const kind of CHANGE_KINDS) {
        const list = from[kind]
        const lines = Array.isArray(list) ? list.filter((s): s is string => typeof s === 'string') : []
        if (lines.length > 0) changes[kind] = lines
      }
      entry[lang] = changes
    }
    notes.push(entry)
  }
  return notes
}

/** Versions after `from`, up to and with `to`, newest first. */
export function notesBetween(notes: VersionNotes[], from: string, to: string): VersionNotes[] {
  return notes
    .filter((n) => compareVersions(n.version, from) > 0 && compareVersions(n.version, to) <= 0)
    .sort((a, b) => compareVersions(b.version, a.version))
}
