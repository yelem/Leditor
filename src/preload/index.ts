import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { IpcChannels, type AppApi } from '@shared/ipc-contract'
import type { AiGrammarProgress, AiStreamEvent } from '@shared/ai-types'
import type { ExportProgress } from '@shared/export-types'
import type { UpdateStatus } from '@shared/update-types'

/**
 * The renderer → main bridge. The only channel the UI has to main-process
 * capabilities. No direct Node/filesystem access from the renderer.
 */
const api: AppApi = {
  ping: () => ipcRenderer.invoke(IpcChannels.ping),
  project: {
    create: (forBook) => ipcRenderer.invoke(IpcChannels.projectCreate, forBook),
    open: () => ipcRenderer.invoke(IpcChannels.projectOpen),
    openPath: (projectPath) => ipcRenderer.invoke(IpcChannels.projectOpenPath, projectPath),
    reachable: (projectPaths) => ipcRenderer.invoke(IpcChannels.projectReachable, projectPaths),
    saveSettings: (projectPath, changed) =>
      ipcRenderer.invoke(IpcChannels.projectSaveSettings, projectPath, changed),
    stats: (projectPath) => ipcRenderer.invoke(IpcChannels.projectStats, projectPath),
    statsReport: (projectPath) => ipcRenderer.invoke(IpcChannels.projectStatsReport, projectPath),
    search: (projectPath, query, caseSensitive) =>
      ipcRenderer.invoke(IpcChannels.projectSearch, projectPath, query, caseSensitive),
    saveImage: (projectPath, data) => ipcRenderer.invoke(IpcChannels.projectSaveImage, projectPath, data),
    importBook: (projectPath, title, nodes) =>
      ipcRenderer.invoke(IpcChannels.projectImport, projectPath, title, nodes)
  },
  document: {
    load: (projectPath, nodeId) =>
      ipcRenderer.invoke(IpcChannels.documentLoad, projectPath, nodeId),
    save: (projectPath, nodeId, content) =>
      ipcRenderer.invoke(IpcChannels.documentSave, projectPath, nodeId, content)
  },
  canvas: {
    load: (projectPath, nodeId) => ipcRenderer.invoke(IpcChannels.canvasLoad, projectPath, nodeId),
    save: (projectPath, nodeId, items) =>
      ipcRenderer.invoke(IpcChannels.canvasSave, projectPath, nodeId, items),
    find: (projectPath, targetId) =>
      ipcRenderer.invoke(IpcChannels.canvasFind, projectPath, targetId),
    cardPlaces: (projectPath) => ipcRenderer.invoke(IpcChannels.cardPlaces, projectPath),
    loadCards: (projectPath) => ipcRenderer.invoke(IpcChannels.cardsLoad, projectPath),
    saveCards: (projectPath, cards) => ipcRenderer.invoke(IpcChannels.cardsSave, projectPath, cards)
  },
  tree: {
    create: (projectPath, parentId, type, title, index) =>
      ipcRenderer.invoke(IpcChannels.treeCreate, projectPath, parentId, type, title, index),
    rename: (projectPath, nodeId, title) =>
      ipcRenderer.invoke(IpcChannels.treeRename, projectPath, nodeId, title),
    remove: (projectPath, nodeId) =>
      ipcRenderer.invoke(IpcChannels.treeRemove, projectPath, nodeId),
    move: (projectPath, nodeIds, newParentId, index) =>
      ipcRenderer.invoke(IpcChannels.treeMove, projectPath, nodeIds, newParentId, index),
    duplicate: (projectPath, nodeId) =>
      ipcRenderer.invoke(IpcChannels.treeDuplicate, projectPath, nodeId),
    setSynopsis: (projectPath, nodeId, synopsis) =>
      ipcRenderer.invoke(IpcChannels.treeSynopsis, projectPath, nodeId, synopsis)
  },
  trash: {
    move: (projectPath, nodeIds) => ipcRenderer.invoke(IpcChannels.trashMove, projectPath, nodeIds),
    restore: (projectPath, nodeId) =>
      ipcRenderer.invoke(IpcChannels.trashRestore, projectPath, nodeId),
    delete: (projectPath, nodeId) =>
      ipcRenderer.invoke(IpcChannels.trashDelete, projectPath, nodeId),
    empty: (projectPath) => ipcRenderer.invoke(IpcChannels.trashEmpty, projectPath)
  },
  settings: {
    get: () => ipcRenderer.invoke(IpcChannels.settingsGet),
    set: (settings) => ipcRenderer.invoke(IpcChannels.settingsSet, settings)
  },
  backup: {
    projectOpened: (projectPath) =>
      ipcRenderer.invoke(IpcChannels.backupProjectOpened, projectPath),
    projectClosing: (projectPath) =>
      ipcRenderer.invoke(IpcChannels.backupProjectClosing, projectPath),
    snapshot: (projectPath, reason) =>
      ipcRenderer.invoke(IpcChannels.backupSnapshot, projectPath, reason),
    list: (projectPath) => ipcRenderer.invoke(IpcChannels.backupList, projectPath),
    restore: (projectPath, id) => ipcRenderer.invoke(IpcChannels.backupRestore, projectPath, id),
    delete: (projectPath, id) => ipcRenderer.invoke(IpcChannels.backupDelete, projectPath, id),
    versions: (projectPath, nodeId) => ipcRenderer.invoke(IpcChannels.backupVersions, projectPath, nodeId),
    version: (projectPath, id, nodeId) => ipcRenderer.invoke(IpcChannels.backupVersion, projectPath, id, nodeId),
    recoverable: () => ipcRenderer.invoke(IpcChannels.backupRecoverable),
    recover: (key, id) => ipcRenderer.invoke(IpcChannels.backupRecover, key, id),
    forget: (key) => ipcRenderer.invoke(IpcChannels.backupForget, key),
    pickLocation: () => ipcRenderer.invoke(IpcChannels.backupPickLocation),
    resetLocation: () => ipcRenderer.invoke(IpcChannels.backupResetLocation)
  },
  dialog: {
    pickDirectory: () => ipcRenderer.invoke(IpcChannels.dialogPickDirectory),
    openPath: (path) => ipcRenderer.invoke(IpcChannels.shellOpenPath, path)
  },
  export: {
    run: (projectPath, options) => ipcRenderer.invoke(IpcChannels.exportRun, projectPath, options),
    lastDir: (projectPath, workId) =>
      ipcRenderer.invoke(IpcChannels.exportLastDir, projectPath, workId ?? null),
    onProgress: (callback) => {
      const listener = (_e: unknown, progress: ExportProgress): void => callback(progress)
      ipcRenderer.on(IpcChannels.exportProgress, listener)
      return () => ipcRenderer.removeListener(IpcChannels.exportProgress, listener)
    }
  },
  app: {
    onOpenProject: (callback) => {
      const listener = (_e: unknown, projectPath: string): void => callback(projectPath)
      ipcRenderer.on(IpcChannels.appOpenProject, listener)
      return () => ipcRenderer.removeListener(IpcChannels.appOpenProject, listener)
    },
    onChangedOutside: (callback) => {
      const listener = (_e: unknown, nodeId: string | null): void => callback(nodeId)
      ipcRenderer.on(IpcChannels.appChangedOutside, listener)
      return () => ipcRenderer.removeListener(IpcChannels.appChangedOutside, listener)
    },
    onWillClose: (callback) => {
      const listener = (): void => callback()
      ipcRenderer.on(IpcChannels.appWillClose, listener)
      return () => ipcRenderer.removeListener(IpcChannels.appWillClose, listener)
    },
    closeReady: (saved) => ipcRenderer.invoke(IpcChannels.appCloseReady, saved),
    setTheme: (theme, dim) => ipcRenderer.invoke(IpcChannels.appSetTheme, theme, dim),
    pathForFile: (file) => {
      try {
        return webUtils.getPathForFile(file)
      } catch {
        return ''
      }
    }
  },
  ai: {
    storageAvailable: () => ipcRenderer.invoke(IpcChannels.aiStorageAvailable),
    keyStatus: (profileId) => ipcRenderer.invoke(IpcChannels.aiKeyStatus, profileId),
    setKey: (profileId, key) => ipcRenderer.invoke(IpcChannels.aiSetKey, profileId, key),
    deleteKey: (profileId) => ipcRenderer.invoke(IpcChannels.aiDeleteKey, profileId),
    test: (draft) => ipcRenderer.invoke(IpcChannels.aiTest, draft),
    listModels: (draft) => ipcRenderer.invoke(IpcChannels.aiListModels, draft),
    chat: (requestId, messages) => ipcRenderer.invoke(IpcChannels.aiChat, requestId, messages),
    abort: (requestId) => ipcRenderer.invoke(IpcChannels.aiAbort, requestId),
    improve: (requestId, text, instruction) =>
      ipcRenderer.invoke(IpcChannels.aiImprove, requestId, text, instruction),
    complete: (requestId, messages) =>
      ipcRenderer.invoke(IpcChannels.aiComplete, requestId, messages),
    grammar: (requestId, text) => ipcRenderer.invoke(IpcChannels.aiGrammar, requestId, text),
    onGrammarProgress: (callback) => {
      const listener = (_event: unknown, payload: AiGrammarProgress): void => callback(payload)
      ipcRenderer.on(IpcChannels.aiGrammarProgress, listener)
      return () => ipcRenderer.removeListener(IpcChannels.aiGrammarProgress, listener)
    },
    onStream: (callback) => {
      const listener = (_event: unknown, payload: AiStreamEvent): void => callback(payload)
      ipcRenderer.on(IpcChannels.aiStream, listener)
      return () => ipcRenderer.removeListener(IpcChannels.aiStream, listener)
    },
    chatgpt: {
      status: (profileId) => ipcRenderer.invoke(IpcChannels.aiChatgptStatus, profileId),
      signIn: (profileId) => ipcRenderer.invoke(IpcChannels.aiChatgptSignIn, profileId),
      cancelSignIn: () => ipcRenderer.invoke(IpcChannels.aiChatgptCancelSignIn),
      signOut: (profileId) => ipcRenderer.invoke(IpcChannels.aiChatgptSignOut, profileId)
    }
  },
  workspace: {
    loadChat: (projectPath, workId) =>
      ipcRenderer.invoke(IpcChannels.chatLoad, projectPath, workId),
    saveChat: (projectPath, workId, messages) =>
      ipcRenderer.invoke(IpcChannels.chatSave, projectPath, workId, messages),
    loadSummaries: (projectPath) => ipcRenderer.invoke(IpcChannels.summariesLoad, projectPath),
    saveSummaries: (projectPath, summaries) =>
      ipcRenderer.invoke(IpcChannels.summariesSave, projectPath, summaries),
    loadChatContext: (projectPath) =>
      ipcRenderer.invoke(IpcChannels.chatContextLoad, projectPath),
    saveChatContext: (projectPath, context) =>
      ipcRenderer.invoke(IpcChannels.chatContextSave, projectPath, context),
    loadNote: (projectPath, nodeId) => ipcRenderer.invoke(IpcChannels.noteLoad, projectPath, nodeId),
    saveNote: (projectPath, nodeId, text) =>
      ipcRenderer.invoke(IpcChannels.noteSave, projectPath, nodeId, text)
  },
  editor: {
    onAiAction: (callback) => {
      const listener = (_e: unknown, kind: 'grammar'): void => callback(kind)
      ipcRenderer.on(IpcChannels.editorAiAction, listener)
      return () => ipcRenderer.removeListener(IpcChannels.editorAiAction, listener)
    },
    onCardAction: (callback) => {
      const listener = (_e: unknown, kind: 'create' | 'show', name: string): void => callback(kind, name)
      ipcRenderer.on(IpcChannels.editorCardAction, listener)
      return () => ipcRenderer.removeListener(IpcChannels.editorCardAction, listener)
    },
    spellLanguages: () => ipcRenderer.invoke(IpcChannels.spellLanguages),
    listDictionary: () => ipcRenderer.invoke(IpcChannels.spellListWords),
    addToDictionary: (word) => ipcRenderer.invoke(IpcChannels.spellAddWord, word),
    removeFromDictionary: (word) => ipcRenderer.invoke(IpcChannels.spellRemoveWord, word),
    exportDictionary: () => ipcRenderer.invoke(IpcChannels.spellExportWords),
    importDictionary: () => ipcRenderer.invoke(IpcChannels.spellImportWords)
  },
  update: {
    appVersion: () => ipcRenderer.invoke(IpcChannels.updateAppVersion),
    current: () => ipcRenderer.invoke(IpcChannels.updateCurrent),
    check: () => ipcRenderer.invoke(IpcChannels.updateCheck),
    download: () => ipcRenderer.invoke(IpcChannels.updateDownload),
    install: () => ipcRenderer.invoke(IpcChannels.updateInstall),
    onStatus: (callback) => {
      const listener = (_e: unknown, status: UpdateStatus): void => callback(status)
      ipcRenderer.on(IpcChannels.updateStatus, listener)
      return () => ipcRenderer.removeListener(IpcChannels.updateStatus, listener)
    }
  }
}

// window.api is the whole bridge: a fixed set of channels, nothing generic.
// Deliberately no @electron-toolkit/preload `window.electron` here — it would
// hand the renderer ipcRenderer.invoke() on arbitrary channels and undo the
// point of a typed contract.
try {
  contextBridge.exposeInMainWorld('api', api)
} catch (error) {
  console.error('Failed to expose API via contextBridge:', error)
}
