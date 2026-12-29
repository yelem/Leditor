/**
 * Auto-update via electron-updater (GitHub Releases, configured in
 * electron-builder.yml). Disabled outside packaged builds — electron-updater
 * needs a real app-update.yml produced by electron-builder at build time.
 * On macOS it only finds the update; the rest is in mac-update.ts.
 * On Linux an AppImage replaces itself, a .deb asks for the system password.
 */

import { app, BrowserWindow, dialog } from 'electron'
import { autoUpdater, type UpdateInfo } from 'electron-updater'
import { IpcChannels } from '@shared/ipc-contract'
import type { UpdateStatus } from '@shared/update-types'
import { notesBetween, parseNotes, type VersionNotes } from '@shared/whats-new'
import { tMain } from '../i18n'
import { downloadImage, dropOldImages, openImageAndQuit, releasePage, TEST_FEED } from './mac-update'

const BY_HAND = process.platform === 'darwin'

autoUpdater.autoDownload = !BY_HAND
// Not for a .deb: a password prompt as the window closes comes out of nowhere.
autoUpdater.autoInstallOnAppQuit = !BY_HAND && (process.platform !== 'linux' || !!process.env.APPIMAGE)

/** macOS: the update that was found, and its disk image once it is here. */
let found: UpdateInfo | null = null
let image: string | null = null
let downloading = false

let getWindow: () => BrowserWindow | null = () => null
let checking = false
// Interactive checks (button click) show "no update"/error dialogs;
// silent startup checks only surface something when there IS an update.
let interactive = false

let lastStatus: UpdateStatus = { state: 'idle' }

/** For a window that opened after the status was sent. */
export const updateStatus = (): UpdateStatus => lastStatus

const notesOf = (info: UpdateInfo): VersionNotes[] =>
  notesBetween(parseNotes(info.releaseNotes), app.getVersion(), info.version)

function broadcast(status: UpdateStatus): void {
  lastStatus = status
  const win = getWindow()
  if (win && !win.isDestroyed()) win.webContents.send(IpcChannels.updateStatus, status)
}

/** With no window to show the update in, a system dialog asks. */
function promptInstall(version: string): void {
  const options = {
    type: 'info' as const,
    buttons: [tMain('update.restartNow'), tMain('update.later')],
    defaultId: 0,
    cancelId: 1,
    title: tMain('update.readyTitle'),
    message: tMain('update.readyMessage', { version })
  }
  void dialog.showMessageBox(options).then(({ response }) => {
    if (response === 0) autoUpdater.quitAndInstall()
  })
}

/** Wire autoUpdater events once. Call before the first check. */
export function initUpdater(getMainWindow: () => BrowserWindow | null): void {
  getWindow = getMainWindow
  if (BY_HAND) {
    if (TEST_FEED) autoUpdater.setFeedURL({ provider: 'generic', url: TEST_FEED })
    void dropOldImages()
  }

  autoUpdater.on('checking-for-update', () => {
    broadcast({ state: 'checking' })
  })

  autoUpdater.on('update-available', (info) => {
    if (BY_HAND) {
      checking = false
      found = info
      image = null
      broadcast({ state: 'found', version: info.version, notes: notesOf(info) })
      return
    }
    broadcast({ state: 'available', version: info.version })
  })

  const onUpToDate = (): void => {
    broadcast({ state: 'not-available' })
    checking = false
    if (interactive) {
      const win = getWindow()
      const options = {
        type: 'info' as const,
        title: tMain('update.upToDateTitle'),
        message: tMain('update.upToDateMessage')
      }
      void (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options))
    }
  }
  autoUpdater.on('update-not-available', onUpToDate)

  autoUpdater.on('download-progress', (progress) => {
    broadcast({ state: 'downloading', percent: Math.round(progress.percent) })
  })

  autoUpdater.on('update-downloaded', (info) => {
    checking = false
    broadcast({ state: 'downloaded', version: info.version, notes: notesOf(info) })
    const win = getWindow()
    if (!win || win.isDestroyed()) promptInstall(info.version)
  })

  autoUpdater.on('error', (err) => {
    // The latest release has no files for macOS (yet): nothing to update to.
    if (BY_HAND && (err as { code?: string }).code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND') return onUpToDate()
    checking = false
    broadcast({ state: 'error', message: err.message })
    if (interactive) {
      const win = getWindow()
      const options = {
        type: 'error' as const,
        title: tMain('update.errorTitle'),
        message: err.message
      }
      void (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options))
    }
  })
}

/**
 * Trigger a check. `isInteractive` — the user pressed "Check now": report
 * "up to date" / errors via a dialog. A silent startup check stays quiet
 * unless an update is actually found.
 */
export function checkForUpdates(isInteractive: boolean): void {
  if (!app.isPackaged || checking || downloading) return
  checking = true
  interactive = isInteractive
  autoUpdater.checkForUpdates().catch(() => {
    checking = false
  })
}

/** macOS: get the update that was found. */
export async function downloadUpdate(): Promise<void> {
  if (!found || downloading) return
  const info = found
  downloading = true
  broadcast({ state: 'downloading', percent: 0 })
  try {
    image = await downloadImage(info, (percent) => broadcast({ state: 'downloading', percent }))
    broadcast({ state: 'downloaded', version: info.version, notes: notesOf(info), byHand: true })
  } catch (err) {
    broadcast({ state: 'error', message: (err as Error).message, page: releasePage(info.version) })
  } finally {
    downloading = false
  }
}

export async function quitAndInstall(): Promise<void> {
  if (!BY_HAND) return autoUpdater.quitAndInstall()
  if (!found || !image) return
  try {
    await openImageAndQuit(image)
  } catch (err) {
    broadcast({ state: 'error', message: (err as Error).message, page: releasePage(found.version) })
  }
}
