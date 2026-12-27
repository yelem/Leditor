/**
 * Auto-update IPC handlers (update:appVersion/check/download/install).
 */

import { app, ipcMain } from 'electron'
import { IpcChannels } from '@shared/ipc-contract'
import { checkForUpdates, downloadUpdate, quitAndInstall, updateStatus } from '../services/updater'

export function registerUpdateIpc(): void {
  ipcMain.handle(IpcChannels.updateAppVersion, () => app.getVersion())
  ipcMain.handle(IpcChannels.updateCurrent, () => updateStatus())
  ipcMain.handle(IpcChannels.updateCheck, () => {
    checkForUpdates(true)
  })
  ipcMain.handle(IpcChannels.updateDownload, () => downloadUpdate())
  ipcMain.handle(IpcChannels.updateInstall, () => quitAndInstall())
}
