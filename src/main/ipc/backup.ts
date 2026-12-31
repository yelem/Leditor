/**
 * Backup IPC handlers.
 *
 * Lifecycle events (open/close) come from the renderer, which knows the
 * settings. The currently open project is also tracked here to snapshot it
 * when the app quits (see snapshotOnQuitIfNeeded).
 */

import { app, dialog, ipcMain, type BrowserWindow } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { IpcChannels } from '@shared/ipc-contract'
import type {
  BackupInfo,
  BackupReason,
  ChapterVersion,
  RecoverableProject,
  RestoreResult
} from '@shared/backup-types'
import { type DocumentContent, type OpenProjectResult, PROJECT_EXTENSION } from '@shared/project-types'
import type { GlobalSettings } from '@shared/settings-types'
import { getSettings, saveSettings, withSettingsLock } from '../services/settings'
import {
  type BackupPlaces,
  type CopiesOf,
  backupPlaces,
  chapterVersion,
  chapterVersions,
  copiesOf,
  createSnapshot,
  deleteSnapshot,
  listSnapshots,
  projectsIn,
  recoverProject,
  restoreSnapshot
} from '../services/backup'
import { withLock } from '../services/lock'
import { forgetFiles } from '../services/outside-changes'
import { assertProject, rememberProject, unreadableProjects } from '../services/allowed-paths'
import { tMain } from '../i18n'

let currentProjectPath: string | null = null

/** Copies outside the projects: they stay when a project folder is deleted. */
const spareRoot = (): string => join(app.getPath('userData'), 'backups')

/** Where the copies of a project are written. */
async function placesOf(projectPath: string): Promise<BackupPlaces> {
  const { backup } = await getSettings()
  return backupPlaces(projectPath, backup.customLocation, backup.spare ? spareRoot() : null)
}

/** Where they are looked for: also where they went before the settings changed. */
async function allPlacesOf(projectPath: string): Promise<BackupPlaces> {
  const { backup } = await getSettings()
  const usual = backupPlaces(projectPath, '', spareRoot())
  return backup.customLocation ? [...backupPlaces(projectPath, backup.customLocation, null), ...usual] : usual
}

/** Snapshot under the project lock: never copy files mid-mutation. */
export function lockedSnapshot(projectPath: string, reason: BackupReason): Promise<BackupInfo | null> {
  const made = placesOf(projectPath).then((places) =>
    withLock(projectPath, () => createSnapshot(projectPath, reason, places))
  )
  const ended = made.then(
    () => undefined,
    () => undefined
  )
  underWay.add(ended)
  void ended.then(() => underWay.delete(ended))
  return made
}

/** Copies being made now. */
const underWay = new Set<Promise<void>>()

/** What the renderer was offered to recover, by key. */
let offered = new Map<string, CopiesOf>()

/** Projects with copies outside their folder, and those that could not be opened. */
async function findRecoverable(): Promise<Map<string, CopiesOf>> {
  const { backup } = await getSettings()
  const found = [
    ...(await projectsIn(spareRoot())),
    ...(backup.customLocation ? await projectsIn(backup.customLocation) : [])
  ]
  const paths = new Set([...unreadableProjects(), ...found.map((p) => p.projectPath).filter(Boolean)])
  for (const path of paths) {
    const inside = await copiesOf(backupPlaces(path, '', null)[0], path)
    if (inside) found.push(inside)
  }
  const projects = new Map<string, CopiesOf>()
  for (const one of found) {
    const key = one.projectPath || one.places[0]
    const known = projects.get(key)
    if (!known) {
      projects.set(key, one)
      continue
    }
    known.places.push(...one.places)
    known.copies = await listSnapshots(known.places)
  }
  return projects
}

/** Store the snapshots folder ('' = inside the project). */
function saveBackupLocation(customLocation: string): Promise<GlobalSettings> {
  return withSettingsLock(async () => {
    const current = await getSettings()
    return saveSettings({ ...current, backup: { ...current.backup, customLocation } })
  })
}

export function registerBackupIpc(getWindow: () => BrowserWindow | null): void {
  // The snapshots folder is where main writes copies and, on rotation, deletes
  // them. So it is set only from a pick in a native dialog, never from a path
  // string sent by the renderer (settings:set ignores the field).
  ipcMain.handle(IpcChannels.backupPickLocation, async (): Promise<GlobalSettings> => {
    const win = getWindow()
    const options = {
      title: tMain('main.dlgPickFolder'),
      properties: ['openDirectory' as const, 'createDirectory' as const]
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return getSettings()
    return saveBackupLocation(result.filePaths[0])
  })

  ipcMain.handle(
    IpcChannels.backupResetLocation,
    (): Promise<GlobalSettings> => saveBackupLocation('')
  )

  ipcMain.handle(IpcChannels.backupProjectOpened, async (_event, projectPath: string) => {
    currentProjectPath = assertProject(projectPath)
    const { backup } = await getSettings()
    if (backup.onOpen) {
      await lockedSnapshot(projectPath, 'open')
    }
  })

  ipcMain.handle(IpcChannels.backupProjectClosing, async (_event, projectPath: string) => {
    assertProject(projectPath)
    // Before the copy, not after: by then the project may be open again.
    if (currentProjectPath === projectPath) currentProjectPath = null
    const { backup } = await getSettings()
    if (backup.onClose) {
      await lockedSnapshot(projectPath, 'close')
    }
  })

  ipcMain.handle(
    IpcChannels.backupSnapshot,
    async (_event, projectPath: string, reason: BackupReason): Promise<BackupInfo | null> =>
      lockedSnapshot(assertProject(projectPath), reason)
  )

  ipcMain.handle(IpcChannels.backupList, async (_event, projectPath: string): Promise<BackupInfo[]> => {
    return listSnapshots(await allPlacesOf(assertProject(projectPath)))
  })

  ipcMain.handle(
    IpcChannels.backupRestore,
    async (_event, projectPath: string, id: string): Promise<RestoreResult> => {
      const from = await allPlacesOf(assertProject(projectPath))
      const to = await placesOf(projectPath)
      return withLock(projectPath, () =>
        restoreSnapshot(projectPath, id, from, to).finally(() => forgetFiles(projectPath))
      )
    }
  )

  ipcMain.handle(IpcChannels.backupDelete, async (_event, projectPath: string, id: string) => {
    return deleteSnapshot(await allPlacesOf(assertProject(projectPath)), id)
  })

  ipcMain.handle(
    IpcChannels.backupVersions,
    async (_event, projectPath: string, nodeId: string): Promise<ChapterVersion[]> =>
      chapterVersions(assertProject(projectPath), await allPlacesOf(projectPath), nodeId)
  )

  ipcMain.handle(
    IpcChannels.backupVersion,
    async (_event, projectPath: string, id: string, nodeId: string): Promise<DocumentContent> =>
      chapterVersion(await allPlacesOf(assertProject(projectPath)), id, nodeId)
  )

  ipcMain.handle(IpcChannels.backupRecoverable, async (): Promise<RecoverableProject[]> => {
    offered = await findRecoverable()
    return [...offered]
      .map(([key, { title, projectPath, copies, places }]) => ({
        key,
        title,
        projectPath,
        copies,
        removable: places.some((place) => place.startsWith(spareRoot()))
      }))
      .sort((a, b) => (a.copies[0].id < b.copies[0].id ? 1 : -1))
  })

  ipcMain.handle(
    IpcChannels.backupRecover,
    async (_event, key: string, id: string): Promise<(OpenProjectResult & { damaged: string[] }) | null> => {
      const from = offered.get(key)
      if (!from) throw new Error(tMain('main.errSnapshotMissing'))
      const name = from.title.replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' ').trim() || tMain('main.dlgDefaultProjectName')
      const options = {
        title: tMain('main.dlgRecover'),
        buttonLabel: tMain('main.dlgCreate'),
        defaultPath: join(app.getPath('documents'), `${tMain('main.recoveredName', { name })}${PROJECT_EXTENSION}`),
        filters: [{ name: tMain('main.dlgProjectFilter'), extensions: ['bookproj'] }]
      }
      const win = getWindow()
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
      if (result.canceled || !result.filePath) return null
      const projectPath = result.filePath.endsWith(PROJECT_EXTENSION)
        ? result.filePath
        : `${result.filePath}${PROJECT_EXTENSION}`
      const { manifest, damaged } = await recoverProject(from, id, projectPath)
      rememberProject(projectPath)
      return { projectPath, manifest, damaged }
    }
  )

  // Only the program's own folder: copies elsewhere are the user's files.
  ipcMain.handle(IpcChannels.backupForget, async (_event, key: string): Promise<void> => {
    for (const place of offered.get(key)?.places ?? []) {
      if (place.startsWith(spareRoot())) await fs.rm(place, { recursive: true, force: true })
    }
  })
}

/**
 * Snapshot of the current project on app quit (if enabled in settings), and the
 * end of the copies being made: a project may have been closed just before.
 * Bounded by a timeout: quitting must not hang on a long backup of a large
 * project (slow disk, antivirus) — that would delay process shutdown.
 */
export async function snapshotOnQuitIfNeeded(timeoutMs = 8000): Promise<void> {
  const path = currentProjectPath
  currentProjectPath = null
  // Backup errors on quit are ignored.
  const { backup } = await getSettings()
  if (path && backup.onClose) void lockedSnapshot(path, 'close').catch(() => undefined)
  await Promise.race([
    Promise.all(underWay),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))
  ])
}
