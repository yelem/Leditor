import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import type { NodeType, ProjectManifest, ProjectSettings, TreeNode } from '@shared/project-types'
import { findNode } from '@renderer/lib/tree'
import { turnTo } from '@renderer/lib/center-transition'
import {
  type RecentProject,
  openedBefore,
  readRecent,
  splitPath,
  withOlder,
  withOpened,
  without,
  writeRecent
} from '@renderer/lib/recent-projects'
import { flushAll, flushToLeave, registerFlusher } from '@renderer/lib/flush-registry'
import { focusChapter } from '@renderer/lib/focus-chapter'
import { onChapterWritten, takeUnwritten } from '@renderer/lib/chapter-io'
import { takeUnwrittenNotes } from '@renderer/lib/note-io'
import { onSynopsisWritten, writeSynopsis } from '@renderer/lib/synopsis-io'
import {
  type PaneLayout,
  activePane,
  closePane,
  dropMissing,
  openBeside,
  openInPanes,
  parsePanes,
  singlePane
} from './panes'
import { reloadCards, settleCards } from './cards'
import { tGlobal } from '@renderer/lib/i18n'
import { ipcErrorText } from '@renderer/lib/ipc-error'

/** Scope of the combined single-page view. */
export type CombinedScope =
  | { type: 'all' }
  | { type: 'folder'; id: string }
  /** Chapters and folders picked in the tree. */
  | { type: 'picked'; ids: string[] }

/** Scope of the card board. */
export type BoardScope = Exclude<CombinedScope, { type: 'picked' }>

interface ProjectState {
  projectPath: string | null
  manifest: ProjectManifest | null
  /** Chapters open side by side. */
  layout: PaneLayout
  busy: boolean
  /** The last project is being opened at the start of the program. */
  restoring: boolean
  error: string | null
  /** Something to know that is not a failure, in a quiet banner. */
  notice: string | null
  /** Active combined view (or null — the regular editor). */
  combinedScope: CombinedScope | null
  /** Active card board (or null). */
  boardScope: BoardScope | null
  /** Open canvas (or null). */
  canvasId: string | null
  /** What to show on the open canvas: an item id, once per `seq`. */
  canvasFocus: { itemId: string; seq: number } | null
  /** The canvas the open chapter was entered from: offered to go back to. */
  returnCanvasId: string | null
  /** Grows with every restored backup: what was read from disk is outdated. */
  restoreCount: number
}

interface ProjectContextValue extends ProjectState {
  /** The chapter in the active pane. */
  activeDocId: string | null
  createProject: () => Promise<void>
  openProject: () => Promise<void>
  /** Show a book just imported: the project it is in and its first chapter. */
  showImported: (project: { projectPath: string; manifest: ProjectManifest }, firstDocId: string | null) => void
  /** Open a project by a known path (drag-and-drop / association). */
  openProjectByPath: (path: string) => Promise<void>
  closeProject: () => Promise<void>
  /** Projects opened before, the latest first. */
  recent: RecentProject[]
  /** Take a project off that list; its files stay. */
  forgetProject: (path: string) => void
  selectDocument: (nodeId: string) => void
  /** Open a chapter next to a pane (the active one), side by side with it. */
  openBesidePane: (nodeId: string, paneId?: string, side?: 'before' | 'after') => void
  activatePane: (paneId: string) => void
  closeEditorPane: (paneId: string) => void
  /** Open a canvas; `itemId` — brought to the middle and selected. */
  openCanvas: (nodeId: string, itemId?: string) => void
  /** Leave the canvas for the chapter that was open. */
  closeCanvas: () => void
  /** Open a chapter from the open canvas, with a way back to it. */
  openFromCanvas: (docId: string) => void
  /** Drop the way back to the canvas. */
  forgetReturnCanvas: () => void
  /** Change the project's writing-area settings (saved to project.json). */
  updateSettings: (partial: Partial<ProjectSettings>) => Promise<void>
  clearError: () => void
  clearNotice: () => void
  /** Show a background failure (auto-snapshot and the like) in the error banner. */
  reportBackupError: (err: unknown) => void

  // Tree mutations (applied in main, return the updated manifest).
  createTreeNode: (
    parentId: string | null,
    type: NodeType,
    index?: number
  ) => Promise<string | null>
  renameTreeNode: (nodeId: string, title: string) => Promise<void>
  /** Move nodes to trash (with subtrees). */
  trashNodes: (nodeIds: string[]) => Promise<void>
  /** Restore a node from trash. */
  restoreFromTrash: (nodeId: string) => Promise<void>
  /** Permanently delete a trash item. */
  deleteFromTrash: (nodeId: string) => Promise<void>
  /** Empty the whole trash. */
  emptyTrash: () => Promise<void>
  moveTreeNodes: (nodeIds: string[], newParentId: string | null, index: number) => Promise<void>
  duplicateTreeNode: (nodeId: string) => Promise<string | null>
  /** Restore the project from a snapshot (with a protective copy of the current state); rejects when it was not. */
  restoreBackup: (id: string) => Promise<void>
  /** Make a new project out of a copy of a lost one. False: cancelled. */
  recoverProject: (key: string, id: string) => Promise<boolean>
  /** Report a document save (triggers chat-context recomputation). */
  bumpDocVersion: () => void
  /** Open the combined view (everything/one folder as a single page). */
  showCombined: (scope: CombinedScope) => void
  /** Close the combined view. */
  closeCombined: () => void
  /** Open the card board (everything/one folder). */
  showBoard: (scope: BoardScope) => void
  /** Close the card board. */
  closeBoard: () => void
  /** Set a chapter's synopsis (empty text clears it). */
  setSynopsis: (nodeId: string, synopsis: string) => Promise<void>
}

export const NEW_NODE_TITLE = {
  folder: 'tree.newFolder',
  document: 'tree.newDocument',
  canvas: 'tree.newCanvas'
} as const satisfies Record<NodeType, string>

export const LAST_PROJECT_KEY = 'book-editor.lastProjectPath'
const lastCanvasKey = (projectPath: string): string => `book-editor.lastCanvas:${projectPath}`
const panesKey = (projectPath: string): string => `book-editor.panes:${projectPath}`

function readJson(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}
const lastDocKey = (projectPath: string): string => `book-editor.lastDoc:${projectPath}`

const INITIAL_STATE: ProjectState = {
  projectPath: null,
  manifest: null,
  layout: singlePane(null),
  busy: false,
  restoring: false,
  error: null,
  notice: null,
  combinedScope: null,
  boardScope: null,
  canvasId: null,
  canvasFocus: null,
  returnCanvasId: null,
  restoreCount: 0
}

const firstChapter = (tree: TreeNode[]): string | null => {
  for (const node of tree) {
    const id = node.type === 'document' ? node.id : firstChapter(node.children)
    if (id) return id
  }
  return null
}

/** Changes of the project under way: it is not left before they end. */
const underWay = new Set<Promise<unknown>>()
function change<T>(work: Promise<T>): Promise<T> {
  underWay.add(work)
  const done = (): void => void underWay.delete(work)
  work.then(done, done)
  return work
}
registerFlusher(async () => {
  await Promise.allSettled([...underWay])
})

const withSynopsis = (nodes: TreeNode[], id: string, synopsis: string): TreeNode[] =>
  nodes.map((n) => (n.id === id ? { ...n, synopsis } : { ...n, children: withSynopsis(n.children, id, synopsis) }))

/** The center shows one thing: every other view gives way. */
const CENTER_CLEAR = { combinedScope: null, boardScope: null, canvasId: null } as const

const ProjectContext = createContext<ProjectContextValue | null>(null)
const DocVersionContext = createContext(0)

/** What main said, without Electron's "Error invoking remote method" wrapper. */
const errorMessage = ipcErrorText

const damagedNote = (titles: string[]): string | null =>
  titles.length > 0 ? tGlobal('backups.damaged', { list: titles.join(', ') }) : null

export function ProjectProvider({ children }: { children: ReactNode }): JSX.Element {
  const [state, setState] = useState<ProjectState>(() => ({
    ...INITIAL_STATE,
    restoring: localStorage.getItem(LAST_PROJECT_KEY) !== null
  }))
  const [recent, setRecent] = useState(readRecent)
  const [older] = useState(openedBefore)
  useEffect(() => writeRecent(recent), [recent])
  // The list is new: it begins with what earlier versions opened, except what is deleted.
  useEffect(() => {
    if (older.length === 0) return
    void window.api.project
      .reachable(older.map((p) => p.path))
      .then((found) => setRecent((list) => withOlder(list, older.filter((_, i) => found[i] !== 'gone'))))
  }, [older])
  /** Change the state, unless another project is open by now. */
  const inProject = useCallback(
    (path: string, next: (s: ProjectState) => ProjectState) => setState((s) => (s.projectPath === path ? next(s) : s)),
    []
  )
  useEffect(() => {
    onSynopsisWritten((path, manifest) => inProject(path, (s) => ({ ...s, manifest })))
    // Told once, not at every attempt to write again.
    let told = ''
    return onChapterWritten((_key, ok, err) => {
      const error = ok ? '' : errorMessage(err)
      if (error && error !== told) setState((s) => ({ ...s, error }))
      if (!error && told) setState((s) => (s.error === told ? { ...s, error: null } : s))
      told = error
    })
  }, [inProject])
  /** Counts the projects asked for: the answer to an earlier request is not shown. */
  const asked = useRef(0)

  const forgetProject = useCallback((path: string) => setRecent((list) => without(list, path)), [])
  // Kept out of the main context value: it changes on every autosave and only
  // the chat panel cares. Inside the main value it re-rendered the whole app.
  const [docVersion, setDocVersion] = useState(0)
  const stateRef = useRef(state)
  stateRef.current = state

  const reportBackupError = useCallback(
    (err: unknown) =>
      setState((s) => ({ ...s, error: `${tGlobal('backups.error')}: ${errorMessage(err)}` })),
    []
  )

  const applyOpened = useCallback(
    (result: { projectPath: string; manifest: ProjectManifest }) => {
      asked.current++
      // Straight from another project: it gets its copy on closing too.
      const left = stateRef.current.projectPath
      if (left && left !== result.projectPath) void window.api.backup.projectClosing(left).catch(reportBackupError)
      localStorage.setItem(LAST_PROJECT_KEY, result.projectPath)
      const { title } = result.manifest
      setRecent((list) =>
        withOpened(list, { path: result.projectPath, title: title || splitPath(result.projectPath).name, openedAt: Date.now() })
      )
      // Restore the open chapters that still exist.
      const layout = parsePanes(
        readJson(panesKey(result.projectPath)),
        localStorage.getItem(lastDocKey(result.projectPath)),
        (id) => findNode(result.manifest.tree, id) !== null
      )
      const lastCanvas = localStorage.getItem(lastCanvasKey(result.projectPath))
      const canvasId =
        lastCanvas && findNode(result.manifest.tree, lastCanvas)?.type === 'canvas' ? lastCanvas : null
      setState({
        projectPath: result.projectPath,
        manifest: result.manifest,
        layout,
        busy: false,
        restoring: false,
        error: null,
        notice: null,
        combinedScope: null,
        boardScope: null,
        canvasId,
        canvasFocus: null,
        returnCanvasId: null,
        restoreCount: 0
      })
      setDocVersion((v) => v + 1)
      // Snapshot on open (main decides based on settings).
      void window.api.backup.projectOpened(result.projectPath).catch(reportBackupError)
    },
    [reportBackupError]
  )

  // Restore the last project on startup.
  useEffect(() => {
    const lastPath = localStorage.getItem(LAST_PROJECT_KEY)
    if (!lastPath) return
    let cancelled = false
    const request = ++asked.current
    const stale = (): boolean => cancelled || request !== asked.current
    setState((s) => ({ ...s, busy: true }))
    window.api.project
      .openPath(lastPath)
      .then((result) => {
        if (!stale()) applyOpened(result)
      })
      .catch((err: unknown) => {
        // Not forgotten: its disk may only be out of reach for now.
        const error = tGlobal('project.notOpened', { path: lastPath, reason: errorMessage(err) })
        if (!stale()) setState((s) => ({ ...s, busy: false, restoring: false, error }))
      })
    return () => {
      cancelled = true
    }
  }, [applyOpened])

  // Another project, or none, only once everything of this one is written.
  const saveBeforeLeaving = useCallback(async (): Promise<boolean> => {
    if (!stateRef.current.projectPath || (await flushToLeave())) return true
    setState((s) => ({ ...s, busy: false, error: tGlobal('editor.errUnsaved') }))
    return false
  }, [])

  const createProject = useCallback(async () => {
    if (!(await saveBeforeLeaving())) return
    setState((s) => ({ ...s, busy: true, error: null }))
    try {
      const result = await window.api.project.create()
      if (result) {
        applyOpened(result)
        // Straight to writing.
        const first = firstChapter(result.manifest.tree)
        if (first) {
          focusChapter(first)
          setState((s) => ({ ...s, layout: singlePane(first) }))
        }
      }
      else setState((s) => ({ ...s, busy: false }))
    } catch (err) {
      setState((s) => ({ ...s, busy: false, error: errorMessage(err) }))
    }
  }, [applyOpened, saveBeforeLeaving])

  const openProject = useCallback(async () => {
    if (!(await saveBeforeLeaving())) return
    setState((s) => ({ ...s, busy: true, error: null }))
    try {
      const result = await window.api.project.open()
      if (result) applyOpened(result)
      else setState((s) => ({ ...s, busy: false }))
    } catch (err) {
      setState((s) => ({ ...s, busy: false, error: errorMessage(err) }))
    }
  }, [applyOpened, saveBeforeLeaving])

  const openProjectByPath = useCallback(
    async (path: string) => {
      if (!(await saveBeforeLeaving())) return
      const request = ++asked.current
      setState((s) => ({ ...s, busy: true, error: null }))
      try {
        const result = await window.api.project.openPath(path)
        if (request === asked.current) applyOpened(result)
      } catch (err) {
        if (request !== asked.current) return
        const error = tGlobal('project.notOpened', { path, reason: errorMessage(err) })
        setState((s) => ({ ...s, busy: false, restoring: false, error }))
      }
    },
    [applyOpened, saveBeforeLeaving]
  )

  const showImported = useCallback(
    (project: { projectPath: string; manifest: ProjectManifest }, firstDocId: string | null) => {
      if (project.projectPath !== stateRef.current.projectPath) applyOpened(project)
      setState((s) => ({
        ...s,
        ...CENTER_CLEAR,
        manifest: project.manifest,
        layout: firstDocId ? openInPanes(s.layout, firstDocId) : s.layout,
        returnCanvasId: null
      }))
      setDocVersion((v) => v + 1)
    },
    [applyOpened]
  )

  // Open a project on OS request (.bookproj association / launch argument).
  useEffect(
    () => window.api.app.onOpenProject((path) => void openProjectByPath(path)),
    [openProjectByPath]
  )

  useEffect(
    () =>
      window.api.app.onChangedOutside((nodeId) =>
        setState((s) => {
          const title = (nodeId && findNode(s.manifest?.tree ?? [], nodeId)?.title) || tGlobal('canvas.cards')
          return { ...s, notice: tGlobal('project.changedOutside', { title }) }
        })
      ),
    []
  )

  const closeProject = useCallback(async () => {
    const path = stateRef.current.projectPath
    // Pending edits are written before the on-close snapshot copies the files.
    if (!(await saveBeforeLeaving())) return
    // Not waited for: the banner tells when the copy could not be made.
    if (path) void window.api.backup.projectClosing(path).catch(reportBackupError)
    localStorage.removeItem(LAST_PROJECT_KEY)
    asked.current++
    setState(INITIAL_STATE)
  }, [reportBackupError, saveBeforeLeaving])

  const restoreBackup = useCallback(async (id: string): Promise<void> => {
    const path = stateRef.current.projectPath
    if (!path) return
    const { layout, canvasId } = stateRef.current
    const leave = async (): Promise<void> => {
      if (!(await flushAll())) throw new Error(tGlobal('editor.errNotWritten'))
    }
    await leave()
    try {
      // The chapters are closed first: what is on the screen would be written
      // over the restored files.
      setState((s) => ({ ...s, layout: singlePane(null), canvasId: null }))
      await leave()
      const { manifest, damaged } = await change(window.api.backup.restore(path, id))
      takeUnwritten()
      takeUnwrittenNotes()
      const has = (node: string): boolean => findNode(manifest.tree, node) !== null
      inProject(path, (s) => ({
        ...s,
        manifest,
        layout: dropMissing(layout, has),
        canvasId: canvasId && has(canvasId) ? canvasId : null,
        returnCanvasId: null,
        restoreCount: s.restoreCount + 1,
        error: damagedNote(damaged)
      }))
    } catch (err) {
      inProject(path, (s) => ({ ...s, layout, canvasId }))
      throw err
    }
  }, [inProject])

  const recoverProject = useCallback(
    async (key: string, id: string): Promise<boolean> => {
      if (!(await saveBeforeLeaving())) return false
      const result = await window.api.backup.recover(key, id)
      if (!result) return false
      applyOpened(result)
      setState((s) => ({ ...s, error: damagedNote(result.damaged) }))
      return true
    },
    [applyOpened, saveBeforeLeaving]
  )

  const selectDocument = useCallback((nodeId: string, returnTo?: string) => {
    const path = stateRef.current.projectPath
    if (path) localStorage.removeItem(lastCanvasKey(path))
    // Selecting a document exits the combined view, the board and the canvas.
    const apply = (): void =>
      setState((s) => ({
        ...s,
        ...CENTER_CLEAR,
        layout: openInPanes(s.layout, nodeId),
        returnCanvasId: returnTo ?? null
      }))
    if (stateRef.current.canvasId) turnTo('text', apply)
    else apply()
  }, [])

  const openBesidePane = useCallback((nodeId: string, paneId?: string, side: 'before' | 'after' = 'after') => {
    const path = stateRef.current.projectPath
    if (path) localStorage.removeItem(lastCanvasKey(path))
    const apply = (): void =>
      setState((s) => ({
        ...s,
        ...CENTER_CLEAR,
        layout: openBeside(s.layout, nodeId, paneId ?? s.layout.activeId, side)
      }))
    if (stateRef.current.canvasId) turnTo('text', apply)
    else apply()
  }, [])

  const activatePane = useCallback((paneId: string) => {
    setState((s) => (s.layout.activeId === paneId ? s : { ...s, layout: { ...s.layout, activeId: paneId } }))
  }, [])

  const closeEditorPane = useCallback((paneId: string) => {
    setState((s) => ({ ...s, layout: closePane(s.layout, paneId) }))
  }, [])

  // The open chapters come back with the project.
  const { projectPath, layout } = state
  useEffect(() => {
    const doc = activePane(layout).docId
    if (!projectPath || !doc) return
    localStorage.setItem(lastDocKey(projectPath), doc)
    localStorage.setItem(panesKey(projectPath), JSON.stringify(layout))
  }, [projectPath, layout])

  const openCanvas = useCallback((nodeId: string, itemId?: string) => {
    const path = stateRef.current.projectPath
    if (path) localStorage.setItem(lastCanvasKey(path), nodeId)
    const apply = (): void =>
      setState((s) => ({
        ...s,
        ...CENTER_CLEAR,
        canvasId: nodeId,
        canvasFocus: itemId ? { itemId, seq: (s.canvasFocus?.seq ?? 0) + 1 } : null,
        returnCanvasId: null
      }))
    if (stateRef.current.canvasId) apply()
    else turnTo('canvas', apply)
  }, [])

  const closeCanvas = useCallback(() => {
    const path = stateRef.current.projectPath
    if (path) localStorage.removeItem(lastCanvasKey(path))
    turnTo('text', () => setState((s) => ({ ...s, canvasId: null, returnCanvasId: null })))
  }, [])

  const openFromCanvas = useCallback(
    (docId: string) => {
      selectDocument(docId, stateRef.current.canvasId ?? undefined)
    },
    [selectDocument]
  )

  const forgetReturnCanvas = useCallback(() => setState((s) => ({ ...s, returnCanvasId: null })), [])

  const showCombined = useCallback((scope: CombinedScope) => {
    setState((s) => ({ ...s, ...CENTER_CLEAR, combinedScope: scope }))
  }, [])

  const showBoard = useCallback((scope: BoardScope) => {
    setState((s) => ({ ...s, ...CENTER_CLEAR, boardScope: scope }))
  }, [])

  const closeBoard = useCallback(() => {
    setState((s) => ({ ...s, boardScope: null }))
  }, [])

  const setSynopsis = useCallback(
    async (nodeId: string, synopsis: string): Promise<void> => {
      const path = stateRef.current.projectPath
      if (!path) return
      inProject(path, (s) =>
        s.manifest ? { ...s, manifest: { ...s.manifest, tree: withSynopsis(s.manifest.tree, nodeId, synopsis.trim()) } } : s
      )
      // Kept and tried again when it fails.
      await writeSynopsis(path, nodeId, synopsis).catch((err: unknown) =>
        setState((s) => ({ ...s, error: errorMessage(err) }))
      )
    },
    [inProject]
  )

  const closeCombined = useCallback(() => {
    setState((s) => ({ ...s, combinedScope: null }))
  }, [])

  const updateSettings = useCallback(
    async (partial: Partial<ProjectSettings>): Promise<void> => {
      const path = stateRef.current.projectPath
      if (!path) return
      inProject(path, (s) =>
        s.manifest ? { ...s, manifest: { ...s.manifest, settings: { ...s.manifest.settings, ...partial } } } : s
      )
      try {
        const manifest = await change(window.api.project.saveSettings(path, partial))
        inProject(path, (s) => ({ ...s, manifest }))
      } catch (err) {
        setState((s) => ({ ...s, error: errorMessage(err) }))
      }
    },
    [inProject]
  )

  const clearError = useCallback(() => setState((s) => ({ ...s, error: null })), [])
  const clearNotice = useCallback(() => setState((s) => ({ ...s, notice: null })), [])

  const bumpDocVersion = useCallback(() => setDocVersion((v) => v + 1), [])

  const createTreeNode = useCallback(
    async (
      parentId: string | null,
      type: NodeType,
      index?: number
    ): Promise<string | null> => {
      const path = stateRef.current.projectPath
      if (!path) return null
      try {
        const title = tGlobal(NEW_NODE_TITLE[type])
        const { manifest, nodeId } = await change(window.api.tree.create(path, parentId, type, title, index))
        if (stateRef.current.projectPath !== path) return null
        inProject(path, (s) => ({
          ...s,
          manifest,
          // A new chapter takes the place of an open canvas.
          ...(type === 'document'
            ? { layout: openInPanes(s.layout, nodeId), canvasId: null, returnCanvasId: null }
            : {})
        }))
        if (type === 'canvas') openCanvas(nodeId)
        return nodeId
      } catch (err) {
        setState((s) => ({ ...s, error: errorMessage(err) }))
        return null
      }
    },
    [inProject, openCanvas]
  )

  const renameTreeNode = useCallback(async (nodeId: string, title: string): Promise<void> => {
    const path = stateRef.current.projectPath
    if (!path) return
    try {
      const manifest = await change(window.api.tree.rename(path, nodeId, title))
      inProject(path, (s) => ({ ...s, manifest }))
    } catch (err) {
      setState((s) => ({ ...s, error: errorMessage(err) }))
    }
  }, [inProject])

  // An open chapter may be in the trash now: its pane closes.
  const applyTreeManifest = useCallback((path: string, manifest: ProjectManifest): void => {
    inProject(path, (s) => {
      const canvas = (id: string | null): string | null =>
        id && findNode(manifest.tree, id) ? id : null
      return {
        ...s,
        manifest,
        layout: dropMissing(s.layout, (id) => findNode(manifest.tree, id) !== null),
        canvasId: canvas(s.canvasId),
        returnCanvasId: canvas(s.returnCanvasId)
      }
    })
  }, [inProject])

  const trashNodes = useCallback(
    async (nodeIds: string[]): Promise<void> => {
      const path = stateRef.current.projectPath
      if (!path || nodeIds.length === 0) return
      try {
        applyTreeManifest(path, await change(window.api.trash.move(path, nodeIds)))
      } catch (err) {
        setState((s) => ({ ...s, error: errorMessage(err) }))
      }
    },
    [applyTreeManifest]
  )

  const restoreFromTrash = useCallback(async (nodeId: string): Promise<void> => {
    const path = stateRef.current.projectPath
    if (!path) return
    try {
      const manifest = await change(window.api.trash.restore(path, nodeId))
      inProject(path, (s) => ({ ...s, manifest }))
    } catch (err) {
      setState((s) => ({ ...s, error: errorMessage(err) }))
    }
  }, [inProject])

  const deleteFromTrash = useCallback(async (nodeId: string): Promise<void> => {
    const path = stateRef.current.projectPath
    if (!path) return
    try {
      // Cards of a folder go with it: the last edits must be in the file
      // before, and what is left of them is read again after.
      if (!(await flushAll())) throw new Error(tGlobal('editor.errNotWritten'))
      const manifest = await change(window.api.trash.delete(path, nodeId))
      reloadCards(path)
      inProject(path, (s) => ({ ...s, manifest }))
    } catch (err) {
      setState((s) => ({ ...s, error: errorMessage(err) }))
    }
  }, [inProject])

  const emptyTrash = useCallback(async (): Promise<void> => {
    const path = stateRef.current.projectPath
    if (!path) return
    try {
      if (!(await flushAll())) throw new Error(tGlobal('editor.errNotWritten'))
      const manifest = await change(window.api.trash.empty(path))
      reloadCards(path)
      inProject(path, (s) => ({ ...s, manifest }))
    } catch (err) {
      setState((s) => ({ ...s, error: errorMessage(err) }))
    }
  }, [inProject])

  const moveTreeNodes = useCallback(
    async (nodeIds: string[], newParentId: string | null, index: number): Promise<void> => {
      const path = stateRef.current.projectPath
      if (!path) return
      try {
        const before = stateRef.current.manifest?.tree
        const manifest = await change(window.api.tree.move(path, nodeIds, newParentId, index))
        inProject(path, (s) => ({ ...s, manifest }))
        if (before) await settleCards(path, manifest.tree, before)
      } catch (err) {
        setState((s) => ({ ...s, error: errorMessage(err) }))
      }
    },
    [inProject]
  )

  const duplicateTreeNode = useCallback(async (nodeId: string): Promise<string | null> => {
    const path = stateRef.current.projectPath
    if (!path) return null
    try {
      // The copy is made from the files on disk: write the last edits first.
      if (!(await flushAll())) throw new Error(tGlobal('editor.errNotWritten'))
      const { manifest, nodeId: newId } = await change(window.api.tree.duplicate(path, nodeId))
      inProject(path, (s) => ({ ...s, manifest }))
      return newId
    } catch (err) {
      setState((s) => ({ ...s, error: errorMessage(err) }))
      return null
    }
  }, [inProject])

  const value = useMemo<ProjectContextValue>(
    () => ({
      ...state,
      recent,
      forgetProject,
      activeDocId: activePane(state.layout).docId,
      createProject,
      showImported,
      openProject,
      openProjectByPath,
      closeProject,
      selectDocument,
      openBesidePane,
      activatePane,
      closeEditorPane,
      openCanvas,
      closeCanvas,
      openFromCanvas,
      forgetReturnCanvas,
      updateSettings,
      clearError,
      clearNotice,
      reportBackupError,
      createTreeNode,
      renameTreeNode,
      trashNodes,
      restoreFromTrash,
      deleteFromTrash,
      emptyTrash,
      moveTreeNodes,
      duplicateTreeNode,
      restoreBackup,
      recoverProject,
      bumpDocVersion,
      showCombined,
      closeCombined,
      showBoard,
      closeBoard,
      setSynopsis
    }),
    [
      state,
      recent,
      forgetProject,
      createProject,
      showImported,
      openProject,
      openProjectByPath,
      closeProject,
      selectDocument,
      openBesidePane,
      activatePane,
      closeEditorPane,
      openCanvas,
      closeCanvas,
      openFromCanvas,
      forgetReturnCanvas,
      updateSettings,
      clearError,
      clearNotice,
      reportBackupError,
      createTreeNode,
      renameTreeNode,
      trashNodes,
      restoreFromTrash,
      deleteFromTrash,
      emptyTrash,
      moveTreeNodes,
      duplicateTreeNode,
      restoreBackup,
      recoverProject,
      bumpDocVersion,
      showCombined,
      closeCombined,
      showBoard,
      closeBoard,
      setSynopsis
    ]
  )

  return (
    <ProjectContext.Provider value={value}>
      <DocVersionContext.Provider value={docVersion}>{children}</DocVersionContext.Provider>
    </ProjectContext.Provider>
  )
}

/** Document-save counter: changes after each chapter autosave. */
export function useDocVersion(): number {
  return useContext(DocVersionContext)
}

export function useProject(): ProjectContextValue {
  const ctx = useContext(ProjectContext)
  if (!ctx) {
    throw new Error('useProject must be used inside <ProjectProvider>')
  }
  return ctx
}
