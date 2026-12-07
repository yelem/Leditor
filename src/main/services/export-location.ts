/**
 * The folder each project last exported to, so the export dialog can offer it
 * again after a restart instead of asking every time.
 *
 * Kept apart from settings.json on purpose: settings are written by the
 * renderer, while a folder read back from here is admitted to allowed-paths
 * without a dialog. So only main ever writes this file, and only with a
 * folder an export has just succeeded in — one assertDirectory already
 * accepted, i.e. one the user picked in a native dialog.
 */

import { app } from 'electron'
import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'
import { atomicWriteJson } from './storage'
import { rememberDirectory } from './allowed-paths'

interface ExportLocations {
  /** Folder of the most recent export from any project (fallback). */
  last: string
  /** Project path → folder of its most recent export. */
  projects: Record<string, string>
  /** Project path + work id (workKeyOf) → folder of that work's last export. */
  works: Record<string, string>
}

/** One project often holds several works, each exported to its own folder. */
function workKeyOf(projectPath: string, workId: string): string {
  return `${resolve(projectPath)}|${workId}`
}

function stringMap(value: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      if (typeof entry === 'string' && entry) out[key] = entry
    }
  }
  return out
}

function locationsFilePath(): string {
  return join(app.getPath('userData'), 'export-locations.json')
}

async function readLocations(): Promise<ExportLocations> {
  try {
    const raw = JSON.parse(await fs.readFile(locationsFilePath(), 'utf8')) as Partial<ExportLocations>
    return {
      last: typeof raw.last === 'string' ? raw.last : '',
      projects: stringMap(raw.projects),
      works: stringMap(raw.works)
    }
  } catch {
    return { last: '', projects: {}, works: {} }
  }
}

/** Record a successful export. `directory` must already have passed assertDirectory. */
export async function rememberExportLocation(
  projectPath: string,
  directory: string,
  workId: string | null = null
): Promise<void> {
  const locations = await readLocations()
  locations.last = directory
  locations.projects[resolve(projectPath)] = directory
  if (workId) locations.works[workKeyOf(projectPath, workId)] = directory
  await atomicWriteJson(locationsFilePath(), locations)
}

/**
 * The folder to preselect: the work's own last export folder, else the
 * project's, else the last one used by any project. Admitted for export only
 * while it still exists as a folder; otherwise null and the user picks one.
 */
export async function recallExportLocation(
  projectPath: string,
  workId: string | null = null
): Promise<string | null> {
  const locations = await readLocations()
  const candidates = [
    workId ? locations.works[workKeyOf(projectPath, workId)] : undefined,
    locations.projects[resolve(projectPath)],
    locations.last
  ]
  for (const candidate of candidates) {
    if (!candidate) continue
    const stat = await fs.stat(candidate).catch(() => null)
    if (!stat?.isDirectory()) continue
    rememberDirectory(candidate)
    return candidate
  }
  return null
}
