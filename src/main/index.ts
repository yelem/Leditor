import { app, shell, BrowserWindow, dialog, ipcMain, Menu, MenuItem, session } from 'electron'
import { join } from 'path'
import { statSync, promises as fs } from 'node:fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { IpcChannels } from '@shared/ipc-contract'
import { PROJECT_EXTENSION } from '@shared/project-types'
import { tMain } from './i18n'
import { getSettings, isAssistantOn } from './services/settings'
import { setSpellLanguages, spellLanguages } from './services/spell-languages'
import { registerProjectIpc } from './ipc/project'
import { registerSettingsIpc } from './ipc/settings'
import { registerBackupIpc, snapshotOnQuitIfNeeded } from './ipc/backup'
import { registerDialogIpc } from './ipc/dialog'
import { registerAiIpc } from './ipc/ai'
import { initChatGpt } from './services/chatgpt/instance'
import { registerCanvasIpc } from './ipc/canvas'
import { registerWorkspaceIpc } from './ipc/workspace'
import { registerExportIpc } from './ipc/export'
import { registerUpdateIpc } from './ipc/updater'
import { initUpdater, checkForUpdates } from './services/updater'
import { handleImageProtocol, registerImageScheme } from './services/images'

let mainWindow: BrowserWindow | null = null

// Chapter pictures are served by the app's own scheme (before ready).
registerImageScheme()

// --- Window frame -------------------------------------------------------------
// The native title bar is hidden: the app toolbar is the title bar, and the
// system window buttons are drawn over its right end (Windows/Linux) or the
// traffic lights over its left end (macOS). Their colors follow the theme.
type FrameTheme = 'light' | 'dark'
/** Toolbar height in the renderer (toolbar.css) minus its bottom border,
 *  which the window buttons must not cover. */
const TITLE_BAR_HEIGHT = 39
const FRAME_COLORS: Record<FrameTheme, { color: string; symbolColor: string; background: string }> = {
  light: { color: '#f6f6f6', symbolColor: '#5c5c5c', background: '#e8e8e8' },
  dark: { color: '#262626', symbolColor: '#b3b3b3', background: '#1a1a1a' }
}
let frameTheme: FrameTheme = 'light'

/** A #rrggbb color under a black layer of opacity `alpha` (a modal backdrop). */
function darken(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16)
  const ch = (shift: number): string =>
    Math.round(((n >> shift) & 0xff) * (1 - alpha))
      .toString(16)
      .padStart(2, '0')
  return `#${ch(16)}${ch(8)}${ch(0)}`
}

function applyFrameTheme(win: BrowserWindow, theme: FrameTheme, dim = 0): void {
  const c = FRAME_COLORS[theme]
  win.setBackgroundColor(c.background)
  if (process.platform !== 'darwin') {
    win.setTitleBarOverlay({
      color: darken(c.color, dim),
      symbolColor: darken(c.symbolColor, dim),
      height: TITLE_BAR_HEIGHT
    })
  }
}
// Project path to open as soon as the renderer is ready.
let pendingProjectPath: string | null = null

// --- Flushing the renderer before close/quit --------------------------------
// Autosave in the renderer is debounced. Before closing the window and before
// the on-quit snapshot we ask the renderer to write unsaved changes immediately
// and wait for confirmation (appCloseReady) — otherwise the last edits are lost.

let rendererFlushed = false
let flushWaiters: Array<(saved: boolean) => void> = []
// Set once app quit has started (Cmd+Q, menu Quit, app.quit()).
let isQuitting = false

function resolveRendererFlush(saved: boolean): void {
  rendererFlushed = saved
  const waiters = flushWaiters
  flushWaiters = []
  for (const resolve of waiters) resolve(saved)
}

/**
 * Ask the renderer to flush unsaved changes; true when all of them are written.
 * No answer in time counts as not written: a slow disk, or a hung window.
 */
function flushRendererBeforeExit(timeoutMs = 5000): Promise<boolean> {
  const win = mainWindow
  if (rendererFlushed || !win || win.isDestroyed() || win.webContents.isLoading() || win.webContents.isCrashed()) {
    return Promise.resolve(true)
  }
  return new Promise((resolve) => {
    flushWaiters.push(resolve)
    win.webContents.send(IpcChannels.appWillClose)
    setTimeout(() => resolve(false), timeoutMs)
  })
}

let asking: Promise<boolean> | null = null

/** Write everything; if that fails, ask. True when the window may close. */
function mayClose(): Promise<boolean> {
  // The window's own closing and a quit may both ask at the same time.
  asking ??= (async () => {
    if (await flushRendererBeforeExit()) return true
    const win = mainWindow
    if (!win || win.isDestroyed()) return true
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      message: tMain('main.unsavedTitle'),
      detail: tMain('main.unsavedDetail'),
      buttons: [tMain('main.unsavedBack'), tMain('main.unsavedClose')],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    })
    rendererFlushed = response === 1
    return rendererFlushed
  })().finally(() => {
    asking = null
  })
  return asking
}

/** Find a *.bookproj folder path among command-line arguments. */
function extractProjectPath(argv: string[]): string | null {
  for (const arg of argv) {
    if (typeof arg !== 'string' || !arg.toLowerCase().endsWith(PROJECT_EXTENSION)) continue
    try {
      if (statSync(arg).isDirectory()) return arg
    } catch {
      /* nonexistent path — skip */
    }
  }
  return null
}

/** Only http(s) and mailto links may be handed to the operating system. */
function isSafeExternalUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url)
    return protocol === 'http:' || protocol === 'https:' || protocol === 'mailto:'
  } catch {
    return false
  }
}

/** Pass an open-project request to the renderer (or defer until the window is ready). */
function requestOpenProject(projectPath: string): void {
  if (mainWindow && !mainWindow.webContents.isLoading()) {
    mainWindow.webContents.send(IpcChannels.appOpenProject, projectPath)
  } else {
    pendingProjectPath = projectPath
  }
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 832,
    minWidth: 900,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    title: 'Leditor',
    backgroundColor: FRAME_COLORS[frameTheme].background,
    titleBarStyle: 'hidden',
    // Window buttons over the toolbar; on macOS `true` only enables the
    // titlebar-area CSS variables the toolbar uses to clear the traffic lights.
    ...(process.platform === 'darwin'
      ? { titleBarOverlay: true, trafficLightPosition: { x: 14, y: 13 } }
      : {
          titleBarOverlay: {
            color: FRAME_COLORS[frameTheme].color,
            symbolColor: FRAME_COLORS[frameTheme].symbolColor,
            height: TITLE_BAR_HEIGHT
          }
        }),
    // Only in development: resources/ is electron-builder's buildResources
    // folder, so it is not inside the packaged app — and a packaged build takes
    // its icon from the executable (Windows) or the bundle (macOS) anyway.
    // Windows needs a multi-size .ico (16/24/32/48…): the title-bar icon
    // is taken from the matching size without scaling.
    ...(app.isPackaged
      ? {}
      : {
          icon: join(
            __dirname,
            '../../resources',
            process.platform === 'win32' ? 'icon.ico' : 'icon.png'
          )
        }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // Architectural principle: the renderer is isolated from Node and the
      // network. The OS sandbox is the layer under that — it is what contains
      // a renderer compromised through Chromium itself, so the preload must
      // stay free of node_modules imports (a sandboxed preload can only
      // require 'electron').
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow = win
  rendererFlushed = false

  // Before the window closes — flush unsaved changes in the renderer, then close.
  let flushedBeforeClose = false
  win.on('close', (event) => {
    if (flushedBeforeClose) return
    event.preventDefault()
    void mayClose().then((may) => {
      if (!may) {
        isQuitting = false
        return
      }
      flushedBeforeClose = true
      // destroy() closes the window without emitting another close event.
      if (!win.isDestroyed()) win.destroy()
      // preventDefault() above cancels an in-progress quit (macOS Cmd+Q):
      // Electron treats a vetoed window close as a vetoed quit. Resume it,
      // otherwise the app stays alive as a windowless process.
      if (isQuitting) app.quit()
    })
  })

  void getSettings().then((s) => setSpellLanguages(win.webContents.session, s))

  // Context menu in editable fields: spelling suggestions, add-to-dictionary,
  // clipboard editing, then the AI check of the selection (in the editor).
  win.webContents.on('context-menu', (_event, params) => {
    if (!params.isEditable) return
    const menu = new Menu()

    if (params.misspelledWord) {
      for (const suggestion of params.dictionarySuggestions) {
        menu.append(
          new MenuItem({
            label: suggestion,
            click: () => win.webContents.replaceMisspelling(suggestion)
          })
        )
      }
      if (params.dictionarySuggestions.length > 0) {
        menu.append(new MenuItem({ type: 'separator' }))
      }
      menu.append(
        new MenuItem({
          label: tMain('main.menuAddToDict'),
          click: () =>
            win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord)
        })
      )
      menu.append(new MenuItem({ type: 'separator' }))
    }

    menu.append(new MenuItem({ role: 'cut', label: tMain('main.menuCut') }))
    menu.append(new MenuItem({ role: 'copy', label: tMain('main.menuCopy') }))
    menu.append(new MenuItem({ role: 'paste', label: tMain('main.menuPaste') }))
    menu.append(new MenuItem({ role: 'selectAll', label: tMain('main.menuSelectAll') }))

    // The AI check applies to the prose editor (contenteditable), not to
    // textarea/input fields.
    const formControl = (params as { formControlType?: string }).formControlType ?? ''
    const isFormField =
      formControl === 'text-area' ||
      formControl.startsWith('input') ||
      formControl.startsWith('select')
    if (!isFormField && params.selectionText.trim().length > 0) {
      menu.append(new MenuItem({ type: 'separator' }))
      if (isAssistantOn()) {
        menu.append(
          new MenuItem({
            label: tMain('main.menuCheckErrors'),
            click: () => win.webContents.send(IpcChannels.editorAiAction, 'grammar')
          })
        )
      }
      // A short selection may be a name: its story card.
      const name = params.selectionText.replace(/\s+/g, ' ').trim()
      if (name.length <= 80) {
        for (const kind of ['create', 'show'] as const) {
          menu.append(
            new MenuItem({
              label: tMain(kind === 'create' ? 'main.menuCreateCard' : 'main.menuShowCard'),
              click: () => win.webContents.send(IpcChannels.editorCardAction, kind, name)
            })
          )
        }
      }
    }
    menu.popup()
  })

  win.on('ready-to-show', () => {
    win.maximize()
    win.show()
  })

  win.on('closed', () => {
    mainWindow = null
  })

  // Once the renderer is ready — send the deferred open-project request.
  win.webContents.on('did-finish-load', () => {
    if (pendingProjectPath) {
      win.webContents.send(IpcChannels.appOpenProject, pendingProjectPath)
      pendingProjectPath = null
    }
  })

  // Nothing may navigate the window away from the app itself: the UI is a
  // single page and every link is external by definition.
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) {
      event.preventDefault()
      if (isSafeExternalUrl(url)) void shell.openExternal(url)
    }
  })

  // External links open in the system browser, not inside the window. The URL
  // can come from the manuscript (a pasted link), so hand only web schemes to
  // the OS — file:, and on Windows anything the shell would execute, must not
  // be launchable by opening a book.
  win.webContents.setWindowOpenHandler((details) => {
    if (isSafeExternalUrl(details.url)) void shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

/** Register all main-process IPC handlers. */
function registerIpcHandlers(): void {
  // Renderer → main health check.
  ipcMain.handle(IpcChannels.ping, () => 'pong')

  // The renderer wrote its unsaved changes — closing/quitting may continue.
  ipcMain.handle(IpcChannels.appCloseReady, (_event, saved: unknown) => {
    resolveRendererFlush(saved === true)
  })

  // Theme changed in the renderer: recolor the window frame.
  ipcMain.handle(IpcChannels.appSetTheme, (e, theme: unknown, dim: unknown) => {
    if (theme !== 'light' && theme !== 'dark') return
    frameTheme = theme
    const alpha = typeof dim === 'number' && dim > 0 ? Math.min(dim, 0.8) : 0
    const win = BrowserWindow.fromWebContents(e.sender)
    if (win && !win.isDestroyed()) applyFrameTheme(win, theme, alpha)
  })

  // Custom spelling dictionary.
  ipcMain.handle(IpcChannels.spellLanguages, async (e) => {
    // macOS picks the language by itself.
    if (process.platform === 'darwin') return null
    const available = e.sender.session.availableSpellCheckerLanguages
    return { available, active: spellLanguages(await getSettings(), available) }
  })
  ipcMain.handle(IpcChannels.spellListWords, () =>
    session.defaultSession.listWordsInSpellCheckerDictionary()
  )
  ipcMain.handle(IpcChannels.spellAddWord, (_e, word: string) => {
    session.defaultSession.addWordToSpellCheckerDictionary(word)
  })
  ipcMain.handle(IpcChannels.spellRemoveWord, (_e, word: string) => {
    session.defaultSession.removeWordFromSpellCheckerDictionary(word)
  })
  ipcMain.handle(IpcChannels.spellExportWords, async (): Promise<boolean> => {
    const words = await session.defaultSession.listWordsInSpellCheckerDictionary()
    const options = {
      title: tMain('main.dlgExportDict'),
      defaultPath: join(app.getPath('documents'), tMain('main.dictFileName')),
      filters: [{ name: tMain('main.dlgTextFile'), extensions: ['txt'] }]
    }
    const result = mainWindow
      ? await dialog.showSaveDialog(mainWindow, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return false
    await fs.writeFile(result.filePath, words.join('\n') + (words.length ? '\n' : ''), 'utf8')
    return true
  })
  ipcMain.handle(IpcChannels.spellImportWords, async (): Promise<string[]> => {
    const options = {
      title: tMain('main.dlgImportDict'),
      properties: ['openFile' as const],
      filters: [{ name: tMain('main.dlgTextFiles'), extensions: ['txt', 'dic'] }]
    }
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) {
      return session.defaultSession.listWordsInSpellCheckerDictionary()
    }
    const raw = await fs.readFile(result.filePaths[0], 'utf8')
    const words = raw
      .split(/\r?\n/)
      .map((w) => w.trim())
      .filter(Boolean)
    for (const word of words) {
      session.defaultSession.addWordToSpellCheckerDictionary(word)
    }
    return session.defaultSession.listWordsInSpellCheckerDictionary()
  })

  // Project and documents.
  registerProjectIpc(() => mainWindow)

  // Global settings.
  registerSettingsIpc()

  // Backups.
  registerBackupIpc(() => mainWindow)

  // Native dialogs (folder picker, etc.).
  registerDialogIpc(() => mainWindow)

  // AI providers. The ChatGPT session manager first.
  initChatGpt()
  registerAiIpc()

  // Canvases and story cards.
  registerCanvasIpc()

  // Workspace data: chat, chapter summaries.
  registerWorkspaceIpc()

  // Project export (Word/FB2/EPUB).
  registerExportIpc()

  // Auto-update (electron-updater / GitHub Releases).
  registerUpdateIpc()
}

// Single application instance: a second launch (incl. double-clicking a
// .bookproj) forwards its path to the existing window and exits.
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
}

app.on('second-instance', (_event, argv) => {
  const projectPath = extractProjectPath(argv)
  if (projectPath) requestOpenProject(projectPath)
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
})

// macOS: opening a project file/folder from Finder.
app.on('open-file', (event, filePath) => {
  event.preventDefault()
  if (filePath.toLowerCase().endsWith(PROJECT_EXTENSION)) requestOpenProject(filePath)
})

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return

  electronApp.setAppUserModelId('com.leditor.app')
  handleImageProtocol()

  // Warm up the language cache for main-process strings (menus, dialogs, errors).
  void getSettings().catch(() => undefined)

  if (process.platform === 'darwin') {
    // macOS: the menu bar is mandatory — without it the standard shortcuts
    // (Cmd+C/V/X/A, Cmd+Q) stop working. The OS localizes system roles itself.
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        { role: 'appMenu' },
        { role: 'fileMenu' },
        { role: 'editMenu' },
        { role: 'windowMenu' }
      ])
    )
  } else {
    // Windows/Linux: remove the default Electron menu (Alt) — the app has its own navigation.
    Menu.setApplicationMenu(null)
  }

  // Allow access to system fonts (Local Font Access API) and nothing else.
  // Ordinary paste (keyboard, context menu) needs no permission; clipboard-read
  // would only let page script read the clipboard silently, which it never does.
  const allowedPermissions = new Set<string>(['local-fonts'])
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(allowedPermissions.has(permission))
  })
  // Some APIs consult the permission *state* without ever raising a request;
  // that path defaults to granted, so it needs the same answer as above.
  session.defaultSession.setPermissionCheckHandler((_wc, permission) =>
    allowedPermissions.has(permission)
  )

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  registerIpcHandlers()

  // Project passed via launch arguments (association/command line).
  const startupProject = extractProjectPath(process.argv.slice(1))
  if (startupProject) pendingProjectPath = startupProject

  // The frame takes the saved theme from the start (no light flash in dark mode).
  await getSettings()
    .then((s) => {
      frameTheme = s.theme
    })
    .catch(() => undefined)
  createWindow()

  // Silent update check on startup (skipped in dev; gated by user settings).
  initUpdater(() => mainWindow)
  void getSettings().then((s) => {
    if (s.autoUpdate.enabled) setTimeout(() => checkForUpdates(false), 3000)
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  // macOS keeps the app running without windows — unless a quit is underway.
  if (process.platform !== 'darwin' || isQuitting) {
    app.quit()
  }
})

// Snapshot of the current project before quitting (if enabled in settings).
let quitHandled = false
app.on('before-quit', (event) => {
  isQuitting = true
  if (quitHandled) return
  event.preventDefault()
  quitHandled = true
  // First flush unsaved changes in the renderer, then snapshot — otherwise
  // the on-quit snapshot captures stale (not-yet-saved) state.
  void mayClose().then(async (may) => {
    if (!may) {
      isQuitting = false
      quitHandled = false
      return
    }
    // While the on-close snapshot is being written, a relaunch must not hit
    // the held lock and silently exit.
    app.releaseSingleInstanceLock()
    await snapshotOnQuitIfNeeded().catch(() => undefined)
    app.quit()
  })
})
