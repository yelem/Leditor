/**
 * The main process of the demo: the program's own handlers for the project,
 * canvases, notes and backups, and short answers for what a page cannot or
 * must not do (the assistant, updates, the system dictionary, folders).
 */
import { IpcChannels } from '@shared/ipc-contract'
import type { ExportOptions, ExportResult } from '@shared/export-types'
import type { GlobalSettings } from '@shared/settings-types'
import type { UpdateStatus } from '@shared/update-types'
import { registerBackupIpc } from '../../../src/main/ipc/backup'
import { registerCanvasIpc } from '../../../src/main/ipc/canvas'
import { registerProjectIpc } from '../../../src/main/ipc/project'
import { registerWorkspaceIpc } from '../../../src/main/ipc/workspace'
import { assertProject } from '../../../src/main/services/allowed-paths'
import { getSettings, saveSettings, withSettingsLock } from '../../../src/main/services/settings'
import { downloadFiles } from './download'
import { ipcMain, send } from './shims/electron'
import { promises as fs } from './shims/fs'

/** Exported files are written here and handed to the browser at once. */
const DOWNLOADS = '/Downloads'

/** The assistant needs an account or a key, and a demo must never ask for one. */
const withoutAssistant = (settings: GlobalSettings): GlobalSettings => ({
  ...settings,
  ai: { ...settings.ai, enabled: false, activeProfileId: null, profiles: [] }
})

function registerSettings(): void {
  ipcMain.handle(IpcChannels.settingsGet, () => getSettings())
  ipcMain.handle(IpcChannels.settingsSet, (_e, incoming: GlobalSettings) =>
    withSettingsLock(() => saveSettings(withoutAssistant(incoming)))
  )
  ipcMain.handle(IpcChannels.aiStorageAvailable, () => false)
  ipcMain.handle(IpcChannels.aiKeyStatus, () => false)
}

function registerFolders(): void {
  ipcMain.handle(IpcChannels.dialogPickDirectory, () => DOWNLOADS)
  ipcMain.handle(IpcChannels.shellOpenPath, () => undefined)
  ipcMain.handle(IpcChannels.exportLastDir, () => DOWNLOADS)
  ipcMain.handle(
    IpcChannels.exportRun,
    async (_e, projectPath: string, options: ExportOptions): Promise<ExportResult> => {
      // The writers of Word and EPUB are large: loaded when someone exports.
      const { exportProject } = await import('../../../src/main/services/export')
      const result = await exportProject(
        assertProject(projectPath),
        { ...options, outputDir: DOWNLOADS },
        (done, total) => send(IpcChannels.exportProgress, { done, total })
      )
      try {
        await downloadFiles(result.files)
      } finally {
        for (const file of result.files) await fs.rm(file, { force: true })
      }
      return result
    }
  )
}

function registerRest(): void {
  ipcMain.handle(IpcChannels.ping, () => 'pong')
  ipcMain.handle(IpcChannels.appCloseReady, () => undefined)
  ipcMain.handle(IpcChannels.appSetTheme, () => undefined)

  const words = new Set<string>()
  ipcMain.handle(IpcChannels.spellLanguages, () => null)
  ipcMain.handle(IpcChannels.spellListWords, () => [...words])
  ipcMain.handle(IpcChannels.spellAddWord, (_e, word: string) => void words.add(word))
  ipcMain.handle(IpcChannels.spellRemoveWord, (_e, word: string) => void words.delete(word))
  ipcMain.handle(IpcChannels.spellExportWords, () => false)
  ipcMain.handle(IpcChannels.spellImportWords, () => [...words])

  ipcMain.handle(IpcChannels.updateAppVersion, () => __APP_VERSION__)
  ipcMain.handle(IpcChannels.updateCurrent, (): UpdateStatus => ({ state: 'idle' }))
  ipcMain.handle(IpcChannels.updateCheck, () =>
    send(IpcChannels.updateStatus, { state: 'not-available' } satisfies UpdateStatus)
  )
}

export async function startHost(): Promise<void> {
  await fs.mkdir(DOWNLOADS, { recursive: true })
  registerProjectIpc(() => null)
  registerCanvasIpc()
  registerWorkspaceIpc()
  registerBackupIpc(() => null)
  registerSettings()
  registerFolders()
  registerRest()
}
