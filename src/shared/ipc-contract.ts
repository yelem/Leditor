/**
 * The IPC contract between renderer and main.
 *
 * Declares channel names and the types of the public API exposed to the
 * renderer via preload (`window.api`). Both main and renderer reference
 * this file — the single source of truth for inter-process communication.
 */

import type {
  DocumentContent,
  ImportNode,
  NodeType,
  OpenProjectResult,
  ProjectManifest,
  ProjectSettings,
  ProjectStats
} from './project-types'
import type { CanvasItem, CanvasPlace } from './canvas-types'
import type { ProjectCards, CardPlaces } from './card-types'
import type { ProjectChatContext } from './context-selection'
import type { GlobalSettings } from './settings-types'
import type { BackupInfo, BackupReason, ChapterVersion, RecoverableProject, RestoreResult } from './backup-types'
import type {
  AiChatMessage,
  ChatMessage,
  AiGrammarProgress,
  AiModelInfo,
  AiProfileDraft,
  AiStreamEvent,
  AiTestResult,
  ChatGptSignOutResult,
  ChatGptStatus,
  GrammarEdit
} from './ai-types'
import type { ExportOptions, ExportProgress, ExportResult } from './export-types'
import type { UpdateStatus } from './update-types'
import type { ProjectSearchResult } from './search-types'
import type { ProjectStatsReport } from './stats-types'
import type { SavedImage } from './image-types'

export const IpcChannels = {
  /** Renderer → main health check. Returns the string "pong". */
  ping: 'app:ping',

  /** Create a new project (location picker dialog). */
  projectCreate: 'project:create',
  /** Open an existing project (folder picker dialog). */
  projectOpen: 'project:open',
  /** Open a project by a known path (no dialog). */
  projectOpenPath: 'project:openPath',
  /** Which of these paths have a project now. */
  projectReachable: 'project:reachable',
  /** Save the project manifest. */
  projectSaveSettings: 'project:save-settings',
  /** Word/character stats for the whole project. */
  projectStats: 'project:stats',
  /** Per-chapter counts and the daily writing log. */
  projectStatsReport: 'project:statsReport',
  /** Full-text search across all chapters. */
  projectSearch: 'project:search',
  /** Store a picture in the project's images/ folder. */
  projectSaveImage: 'project:saveImage',

  /** Load document contents. */
  documentLoad: 'document:load',
  /** Save document contents. */
  documentSave: 'document:save',

  /** Add an imported book to the project. */
  projectImport: 'project:import',

  /** Load a canvas. */
  canvasLoad: 'canvas:load',
  /** Save a canvas. */
  canvasSave: 'canvas:save',
  /** Find a card or a chapter on the project's canvases. */
  canvasFind: 'canvas:find',
  /** Which cards are on each canvas of the project. */
  cardPlaces: 'cards:places',
  /** Load the story cards. */
  cardsLoad: 'cards:load',
  /** Save the story cards. */
  cardsSave: 'cards:save',

  /** Create a tree node (folder/document/canvas). */
  treeCreate: 'tree:create',
  /** Rename a node. */
  treeRename: 'tree:rename',
  /** Remove a node (with its subtree). */
  treeRemove: 'tree:remove',
  /** Move/reorder nodes. */
  treeMove: 'tree:move',
  /** Duplicate a node (with subtree and contents). */
  treeDuplicate: 'tree:duplicate',
  /** Set a node's synopsis. */
  treeSynopsis: 'tree:synopsis',

  /** Move nodes to trash (with subtrees). */
  trashMove: 'trash:move',
  /** Restore a node from trash. */
  trashRestore: 'trash:restore',
  /** Permanently delete a trash item (with its files). */
  trashDelete: 'trash:delete',
  /** Empty the whole trash. */
  trashEmpty: 'trash:empty',

  /** Read global settings. */
  settingsGet: 'settings:get',
  /** Save global settings. */
  settingsSet: 'settings:set',

  /** Project opened (snapshot-on-open + current project tracking). */
  backupProjectOpened: 'backup:projectOpened',
  /** Project is closing (snapshot-on-close). */
  backupProjectClosing: 'backup:projectClosing',
  /** Take a snapshot (manual/interval). */
  backupSnapshot: 'backup:snapshot',
  /** List snapshots. */
  backupList: 'backup:list',
  /** Restore from a snapshot. */
  backupRestore: 'backup:restore',
  /** Delete a snapshot. */
  backupDelete: 'backup:delete',
  /** Earlier texts of one chapter, and the text of one of them. */
  backupVersions: 'backup:versions',
  backupVersion: 'backup:version',
  /** Projects that have copies outside their folder or could not be opened. */
  backupRecoverable: 'backup:recoverable',
  /** Make a new project out of a copy. */
  backupRecover: 'backup:recover',
  /** Delete the copies kept in the program's folder. */
  backupForget: 'backup:forget',
  /** Choose the snapshots folder in a native dialog (main owns this setting). */
  backupPickLocation: 'backup:pickLocation',
  /** Put snapshots back inside the project folder. */
  backupResetLocation: 'backup:resetLocation',

  /** Pick a folder (native dialog). */
  dialogPickDirectory: 'dialog:pickDirectory',
  /** Open a path in the OS (folder/file). */
  shellOpenPath: 'shell:openPath',
  /** Export the project to the chosen format. */
  exportRun: 'export:run',
  /** Export progress (main → renderer). */
  exportProgress: 'export:progress',
  /** Folder the project last exported to, re-admitted for export (or null). */
  exportLastDir: 'export:lastDir',
  /** Request to open a project by path (double click/association/argument). */
  appOpenProject: 'app:openProject',
  /** A file that is open was changed by another program (main → renderer). */
  appChangedOutside: 'app:changedOutside',
  /** Window is closing: renderer must flush unsaved changes (main → renderer). */
  appWillClose: 'app:willClose',
  /** Renderer confirmation: unsaved changes written, safe to close. */
  appCloseReady: 'app:closeReady',
  /** Theme changed: main recolors the window frame (title-bar buttons). */
  appSetTheme: 'app:setTheme',

  /** AI action on the selection, chosen in the context menu (main → renderer). */
  editorAiAction: 'editor:aiAction',
  /** Story card for the selected name, from the context menu (main → renderer). */
  editorCardAction: 'editor:cardAction',
  /** Dictionaries of the spell checker: all there are, and those in use. */
  spellLanguages: 'spell:languages',
  /** Words of the custom dictionary. */
  spellListWords: 'spell:listWords',
  /** Add a word to the dictionary. */
  spellAddWord: 'spell:addWord',
  /** Remove a word from the dictionary. */
  spellRemoveWord: 'spell:removeWord',
  /** Export the custom dictionary to a file. */
  spellExportWords: 'spell:exportWords',
  /** Import words from a file into the dictionary. */
  spellImportWords: 'spell:importWords',

  /** Whether secure key storage is available. */
  aiStorageAvailable: 'ai:storageAvailable',
  /** Whether a key is set for the profile. */
  aiKeyStatus: 'ai:keyStatus',
  /** Save the profile key (into safeStorage). */
  aiSetKey: 'ai:setKey',
  /** Delete the profile key. */
  aiDeleteKey: 'ai:deleteKey',
  /** Test the connection using a profile draft. */
  aiTest: 'ai:test',
  /** List provider models using a draft. */
  aiListModels: 'ai:listModels',
  /** Chat with the active provider (streamed via events). */
  aiChat: 'ai:chat',
  /** Abort a chat request. */
  aiAbort: 'ai:abort',
  /** Improve text according to an instruction. */
  aiImprove: 'ai:improve',
  /** One request, one whole reply (nothing streamed). */
  aiComplete: 'ai:complete',
  /** Check grammar/style (list of edits). */
  aiGrammar: 'ai:grammar',
  /** Chat streaming event channel (main → renderer). */
  aiStream: 'ai:stream',
  /** Grammar-check progress events (main → renderer). */
  aiGrammarProgress: 'ai:grammarProgress',
  /** ChatGPT plan profile: connection state (no secrets). */
  aiChatgptStatus: 'ai:chatgptStatus',
  /** ChatGPT plan profile: sign in through the system browser. */
  aiChatgptSignIn: 'ai:chatgptSignIn',
  /** ChatGPT plan profile: cancel a sign-in waiting for the browser. */
  aiChatgptCancelSignIn: 'ai:chatgptCancelSignIn',
  /** ChatGPT plan profile: sign out (revoke the session, clear tokens). */
  aiChatgptSignOut: 'ai:chatgptSignOut',

  /** Load the conversation of a work. */
  chatLoad: 'workspace:chatLoad',
  /** Save the conversation of a work. */
  chatSave: 'workspace:chatSave',
  /** Load the chapter-summaries cache. */
  summariesLoad: 'workspace:summariesLoad',
  /** Save the chapter-summaries cache. */
  summariesSave: 'workspace:summariesSave',
  /** Load the assistant's settings: attached chapters, instructions. */
  chatContextLoad: 'workspace:chatContextLoad',
  /** Save the assistant's settings: attached chapters, instructions. */
  chatContextSave: 'workspace:chatContextSave',
  /** Load a chapter note. */
  noteLoad: 'workspace:noteLoad',
  /** Save a chapter note. */
  noteSave: 'workspace:noteSave',

  /** Installed app version. */
  updateAppVersion: 'update:appVersion',
  /** The update status as it is now. */
  updateCurrent: 'update:current',
  /** Manually trigger a check for updates (interactive: reports "up to date" too). */
  updateCheck: 'update:check',
  /** macOS: get the update that was found. */
  updateDownload: 'update:download',
  /** Quit and install a downloaded update. */
  updateInstall: 'update:install',
  /** Update status changes (main → renderer). */
  updateStatus: 'update:status'
} as const

export type IpcChannel = (typeof IpcChannels)[keyof typeof IpcChannels]

/**
 * What the start screen shows of a project: it is there, it is not there any
 * more, its disk or folder is out of reach, or it was not found out.
 */
export type Reachable = 'here' | 'gone' | 'away' | 'unknown'

/** Project API (create/open/save). */
export interface ProjectApi {
  /**
   * Opens a dialog and creates a project. null — the user cancelled.
   * `forBook`: the project is for a book about to be imported: named after it, no starter chapter.
   */
  create: (forBook?: string) => Promise<OpenProjectResult | null>
  /** Opens a project-folder picker. null — the user cancelled. */
  open: () => Promise<OpenProjectResult | null>
  /** Opens a project by path (last-project restore, file association). */
  openPath: (projectPath: string) => Promise<OpenProjectResult>
  reachable: (projectPaths: string[]) => Promise<Reachable[]>
  /** Changes the writing-area settings given; returns the manifest as it is now. */
  saveSettings: (projectPath: string, changed: Partial<ProjectSettings>) => Promise<ProjectManifest>
  /** Words/characters across the project (sum over all documents). */
  stats: (projectPath: string) => Promise<ProjectStats>
  /** Per-chapter counts and the daily writing log. */
  statsReport: (projectPath: string) => Promise<ProjectStatsReport>
  /** Search the text of every chapter (as saved on disk). */
  search: (projectPath: string, query: string, caseSensitive: boolean) => Promise<ProjectSearchResult>
  /** Store a picture (PNG or JPEG bytes); returns its src and pixel size. */
  saveImage: (projectPath: string, data: Uint8Array) => Promise<SavedImage>
  /** Add an imported book as a new top-level folder. */
  importBook: (projectPath: string, title: string, nodes: ImportNode[]) => Promise<ImportResult>
}

/** Document API (chapter/scene texts). */
export interface DocumentApi {
  /** Document contents, or null if the file does not exist yet. */
  load: (projectPath: string, nodeId: string) => Promise<DocumentContent | null>
  /** Save document contents. */
  save: (projectPath: string, nodeId: string, content: DocumentContent) => Promise<void>
}

/** Canvases and the story cards shown on them. */
export interface CanvasApi {
  /** Items back to front; an empty list when nothing was drawn yet. */
  load: (projectPath: string, nodeId: string) => Promise<CanvasItem[]>
  save: (projectPath: string, nodeId: string, items: CanvasItem[]) => Promise<void>
  /** Canvases a card or a chapter is on (one place on each), as saved on disk. */
  find: (projectPath: string, targetId: string) => Promise<CanvasPlace[]>
  /** Cards on each canvas, as saved on disk. */
  cardPlaces: (projectPath: string) => Promise<CardPlaces>
  loadCards: (projectPath: string) => Promise<ProjectCards>
  saveCards: (projectPath: string, cards: ProjectCards) => Promise<void>
}

/** Result of a mutation that creates a new node. */
export interface CreateNodeResult {
  manifest: ProjectManifest
  nodeId: string
}

/** Result of an import: the updated tree and what was added to it. */
export interface ImportResult {
  manifest: ProjectManifest
  /** The folder of the imported book. */
  bookId: string
  /** Its first chapter. */
  firstDocId: string | null
}

/** Global application settings API. */
export interface SettingsApi {
  get: () => Promise<GlobalSettings>
  set: (settings: GlobalSettings) => Promise<GlobalSettings>
}

/** Backup API. */
export interface BackupApi {
  /** Notify that a project was opened (snapshot-on-open). */
  projectOpened: (projectPath: string) => Promise<void>
  /** Notify that a project is closing (snapshot-on-close). */
  projectClosing: (projectPath: string) => Promise<void>
  /** Take a snapshot manually / on an interval. Null: nothing changed since the last one. */
  snapshot: (projectPath: string, reason: BackupReason) => Promise<BackupInfo | null>
  /** List snapshots (newest first). */
  list: (projectPath: string) => Promise<BackupInfo[]>
  /** Restore from a snapshot. */
  restore: (projectPath: string, id: string) => Promise<RestoreResult>
  /** Delete a snapshot. */
  delete: (projectPath: string, id: string) => Promise<void>
  /** Earlier texts of a chapter, newest first. */
  versions: (projectPath: string, nodeId: string) => Promise<ChapterVersion[]>
  /** The text of a chapter in a snapshot. */
  version: (projectPath: string, id: string, nodeId: string) => Promise<DocumentContent>
  /** Projects that can be brought back from their copies. */
  recoverable: () => Promise<RecoverableProject[]>
  /** Asks where to put the project, and makes it. Null: cancelled. */
  recover: (key: string, id: string) => Promise<(OpenProjectResult & { damaged: string[] }) | null>
  /** Delete the copies of a project from the program's own folder. */
  forget: (key: string) => Promise<void>
  /**
   * Choose the snapshots folder in a native dialog. Returns the saved settings
   * (unchanged when the dialog was cancelled). settings:set ignores the field:
   * a folder main writes and deletes in must come from the user, not a string.
   */
  pickLocation: () => Promise<GlobalSettings>
  /** Back to the default (inside the project). Returns the saved settings. */
  resetLocation: () => Promise<GlobalSettings>
}

/** General-purpose native dialogs. */
export interface DialogApi {
  /** Pick a folder. null — cancelled. */
  pickDirectory: () => Promise<string | null>
  /** Open a path (folder/file) in the OS. */
  openPath: (path: string) => Promise<void>
}

/** Project export API. */
export interface ExportApi {
  run: (projectPath: string, options: ExportOptions) => Promise<ExportResult>
  /**
   * Folder to offer for an export: the one this work (see exportWorkId) last
   * exported to, else this project's, else the last one used at all, if it
   * still exists.
   */
  lastDir: (projectPath: string, workId?: string | null) => Promise<string | null>
  /** Subscribe to export progress. Returns an unsubscribe function. */
  onProgress: (callback: (progress: ExportProgress) => void) => () => void
}

/** System application events. */
export interface AppEventsApi {
  /** OS request to open a project by path (association/argument/second instance). */
  onOpenProject: (callback: (projectPath: string) => void) => () => void
  /**
   * A file open here had been changed by another program: that version is in
   * the backups now. Told the chapter or canvas, null for the cards.
   */
  onChangedOutside: (callback: (nodeId: string | null) => void) => () => void
  /** Window is closing: pending autosaves must be written immediately. */
  onWillClose: (callback: () => void) => () => void
  /** Tell main that unsaved changes are written — the window may close. */
  closeReady: (saved: boolean) => Promise<void>
  /**
   * Filesystem path of a dropped file or folder ('' when it has none). File.path
   * is gone since Electron 32; webUtils is the replacement and lives in preload.
   */
  pathForFile: (file: File) => string
  /**
   * Match the window frame (title-bar buttons, background) to the theme;
   * `dim` (0..1) darkens it like a modal backdrop of that opacity.
   */
  setTheme: (theme: 'light' | 'dark', dim?: number) => Promise<void>
}

/** Editor link to the native context menu and dictionary. */
export interface EditorApi {
  /** Subscribe to AI actions from the context menu. Returns an unsubscribe function. */
  onAiAction: (callback: (kind: 'grammar') => void) => () => void
  /** Subscribe to card actions on a selected name. Returns an unsubscribe function. */
  onCardAction: (callback: (kind: 'create' | 'show', name: string) => void) => () => void
  /** Dictionaries of the spell checker, all and in use; null where the system chooses. */
  spellLanguages: () => Promise<{ available: string[]; active: string[] } | null>
  /** Words of the custom dictionary. */
  listDictionary: () => Promise<string[]>
  /** Add a word to the dictionary. */
  addToDictionary: (word: string) => Promise<void>
  /** Remove a word from the dictionary. */
  removeFromDictionary: (word: string) => Promise<void>
  /** Export the dictionary to a chosen file. true — saved, false — cancelled. */
  exportDictionary: () => Promise<boolean>
  /** Import words from a chosen file. Returns the updated list. */
  importDictionary: () => Promise<string[]>
}

/** AI provider API. Keys live in main and are never passed to the renderer. */
export interface AiApi {
  /** Whether the system secure storage (for keys) is available. */
  storageAvailable: () => Promise<boolean>
  /** Whether a stored key exists for the profile. */
  keyStatus: (profileId: string) => Promise<boolean>
  /** Save/update the profile key. */
  setKey: (profileId: string, key: string) => Promise<void>
  /** Delete the profile key. */
  deleteKey: (profileId: string) => Promise<void>
  /** Test the connection with the entered profile parameters. */
  test: (draft: AiProfileDraft) => Promise<AiTestResult>
  /** List provider models with the entered parameters. */
  listModels: (draft: AiProfileDraft) => Promise<AiModelInfo[]>
  /** Chat request to the active provider; the reply streams via onStream. */
  chat: (requestId: string, messages: AiChatMessage[]) => Promise<string>
  /** Abort a chat request by requestId. */
  abort: (requestId: string) => Promise<void>
  /** Improve text per instruction (returns the new version). Cancellable by requestId. */
  improve: (requestId: string, text: string, instruction: string) => Promise<string>
  /** Send messages, get the whole reply. Cancellable by requestId. */
  complete: (requestId: string, messages: AiChatMessage[]) => Promise<string>
  /** Check grammar/style (returns a list of edits). Cancellable by requestId. */
  grammar: (requestId: string, text: string) => Promise<GrammarEdit[]>
  /** Subscribe to grammar-check progress. Returns an unsubscribe function. */
  onGrammarProgress: (callback: (event: AiGrammarProgress) => void) => () => void
  /** Subscribe to chat streaming events. Returns an unsubscribe function. */
  onStream: (callback: (event: AiStreamEvent) => void) => () => void
  /**
   * ChatGPT plan profiles. The OAuth flow, tokens and every request to
   * OpenAI stay in main; the renderer sees only this status.
   */
  chatgpt: {
    status: (profileId: string) => Promise<ChatGptStatus>
    /** Opens the official sign-in page; resolves when the browser returns. */
    signIn: (profileId: string) => Promise<ChatGptStatus & { firstPlanUse: boolean }>
    cancelSignIn: () => Promise<void>
    signOut: (profileId: string) => Promise<ChatGptSignOutResult>
  }
}

/** Auto-update API (electron-updater, GitHub Releases). */
export interface UpdateApi {
  /** Installed app version (package.json version of the running build). */
  appVersion: () => Promise<string>
  /** The status as it is now; later changes come through onStatus. */
  current: () => Promise<UpdateStatus>
  /** Manually ask main to check for updates. Result arrives via onStatus. */
  check: () => Promise<void>
  /** macOS: get the update that was found. Progress arrives via onStatus. */
  download: () => Promise<void>
  /** Quit and install a downloaded update. */
  install: () => Promise<void>
  /** Subscribe to update status changes. Returns an unsubscribe function. */
  onStatus: (callback: (status: UpdateStatus) => void) => () => void
}

/** Project workspace data API (chat history, summaries cache). */
export interface WorkspaceApi {
  /** workId — the top-level folder, or '' for chapters outside folders. */
  loadChat: (projectPath: string, workId: string) => Promise<ChatMessage[]>
  saveChat: (projectPath: string, workId: string, messages: ChatMessage[]) => Promise<void>
  loadSummaries: (projectPath: string) => Promise<Record<string, string>>
  saveSummaries: (projectPath: string, summaries: Record<string, string>) => Promise<void>
  loadChatContext: (projectPath: string) => Promise<ProjectChatContext>
  saveChatContext: (projectPath: string, context: ProjectChatContext) => Promise<void>
  loadNote: (projectPath: string, nodeId: string) => Promise<string>
  saveNote: (projectPath: string, nodeId: string, text: string) => Promise<void>
}

/**
 * Project structure (tree) API. Every mutation is applied in main on top of
 * the domain model, persisted to disk, and returns the updated manifest.
 */
export interface TreeApi {
  /**
   * Create a node inside parentId (null — root).
   * index — position among siblings (undefined — append at the end).
   */
  create: (
    projectPath: string,
    parentId: string | null,
    type: NodeType,
    title: string,
    index?: number
  ) => Promise<CreateNodeResult>
  /** Rename a node. */
  rename: (projectPath: string, nodeId: string, title: string) => Promise<ProjectManifest>
  /** Remove a node and its subtree (with content files). */
  remove: (projectPath: string, nodeId: string) => Promise<ProjectManifest>
  /** Move nodes into newParentId (null — root) at position index, in tree order. */
  move: (
    projectPath: string,
    nodeIds: string[],
    newParentId: string | null,
    index: number
  ) => Promise<ProjectManifest>
  /** Duplicate a node (with subtree and a copy of contents). */
  duplicate: (projectPath: string, nodeId: string) => Promise<CreateNodeResult>
  /** Set a node's synopsis (empty text clears it). */
  setSynopsis: (projectPath: string, nodeId: string, synopsis: string) => Promise<ProjectManifest>
}

/**
 * Project trash API. Deletion moves nodes to trash (files remain);
 * files are actually erased only when deleted from the trash.
 */
export interface TrashApi {
  /** Move nodes (with subtrees) to trash. */
  move: (projectPath: string, nodeIds: string[]) => Promise<ProjectManifest>
  /** Restore a node from trash to its original place. */
  restore: (projectPath: string, nodeId: string) => Promise<ProjectManifest>
  /** Permanently delete a trash item (with its content files). */
  delete: (projectPath: string, nodeId: string) => Promise<ProjectManifest>
  /** Empty the whole trash. */
  empty: (projectPath: string) => Promise<ProjectManifest>
}

/**
 * The API surface available in the renderer as `window.api`.
 */
export interface AppApi {
  /** Health check of the link to the main process. */
  ping: () => Promise<string>
  project: ProjectApi
  document: DocumentApi
  canvas: CanvasApi
  tree: TreeApi
  trash: TrashApi
  settings: SettingsApi
  backup: BackupApi
  dialog: DialogApi
  ai: AiApi
  workspace: WorkspaceApi
  editor: EditorApi
  export: ExportApi
  app: AppEventsApi
  update: UpdateApi
}
