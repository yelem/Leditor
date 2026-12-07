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
import type { NodeType, ProjectManifest, ProjectSettings } from '@shared/project-types'
import { findNode } from '@renderer/lib/tree'
import { flushAll } from '@renderer/lib/flush-registry'
import { tGlobal } from '@renderer/lib/i18n'
import { ipcErrorText } from '@renderer/lib/ipc-error'

/** Scope of the combined single-page view. */
export type CombinedScope = { type: 'all' } | { type: 'folder'; id: string }

interface ProjectState {
  projectPath: string | null
  manifest: ProjectManifest | null
  activeDocId: string | null
  busy: boolean
  error: string | null
  /** Active combined view (or null — the regular editor). */
  combinedScope: CombinedScope | null
  /** Active card board (or null). Same scopes as the combined view. */
  boardScope: CombinedScope | null
}

interface ProjectContextValue extends ProjectState {
  createProject: () => Promise<void>
  openProject: () => Promise<void>
  /** Open a project by a known path (drag-and-drop / association). */
  openProjectByPath: (path: string) => Promise<void>
  closeProject: () => void
  selectDocument: (nodeId: string) => void
  /** Save the manifest to disk and update the state. */
  saveManifest: (manifest: ProjectManifest) => Promise<void>
  /** Change the project's writing-area settings (saved to project.json). */
  updateSettings: (partial: Partial<ProjectSettings>) => Promise<void>
  clearError: () => void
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
  moveTreeNode: (nodeId: string, newParentId: string | null, index: number) => Promise<void>
  duplicateTreeNode: (nodeId: string) => Promise<string | null>
  /** Restore the project from a snapshot (with a protective copy of the current state). */
  restoreBackup: (id: string) => Promise<void>
  /** Report a document save (triggers chat-context recomputation). */
  bumpDocVersion: () => void
  /** Open the combined view (everything/one folder as a single page). */
  showCombined: (scope: CombinedScope) => void
  /** Close the combined view. */
  closeCombined: () => void
  /** Open the card board (everything/one folder). */
  showBoard: (scope: CombinedScope) => void
  /** Close the card board. */
  closeBoard: () => void
  /** Set a chapter's synopsis (empty text clears it). */
  setSynopsis: (nodeId: string, synopsis: string) => Promise<void>
}

const LAST_PROJECT_KEY = 'book-editor.lastProjectPath'
const lastDocKey = (projectPath: string): string => `book-editor.lastDoc:${projectPath}`

const INITIAL_STATE: ProjectState = {
  projectPath: null,
  manifest: null,
  activeDocId: null,
  busy: false,
  error: null,
  combinedScope: null,
  boardScope: null
}

const ProjectContext = createContext<ProjectContextValue | null>(null)
const DocVersionContext = createContext(0)

/** What main said, without Electron's "Error invoking remote method" wrapper. */
const errorMessage = ipcErrorText

export function ProjectProvider({ children }: { children: ReactNode }): JSX.Element {
  const [state, setState] = useState<ProjectState>(INITIAL_STATE)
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
      localStorage.setItem(LAST_PROJECT_KEY, result.projectPath)
      // Restore the last open chapter if it still exists.
      const lastDoc = localStorage.getItem(lastDocKey(result.projectPath))
      const activeDocId = lastDoc && findNode(result.manifest.tree, lastDoc) ? lastDoc : null
      setState({
        projectPath: result.projectPath,
        manifest: result.manifest,
        activeDocId,
        busy: false,
        error: null,
        combinedScope: null,
        boardScope: null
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
    setState((s) => ({ ...s, busy: true }))
    window.api.project
      .openPath(lastPath)
      .then((result) => {
        if (!cancelled) applyOpened(result)
      })
      .catch(() => {
        // The project may have been moved/deleted — forget it.
        localStorage.removeItem(LAST_PROJECT_KEY)
        if (!cancelled) setState((s) => ({ ...s, busy: false }))
      })
    return () => {
      cancelled = true
    }
  }, [applyOpened])

  const createProject = useCallback(async () => {
    setState((s) => ({ ...s, busy: true, error: null }))
    try {
      const result = await window.api.project.create()
      if (result) applyOpened(result)
      else setState((s) => ({ ...s, busy: false }))
    } catch (err) {
      setState((s) => ({ ...s, busy: false, error: errorMessage(err) }))
    }
  }, [applyOpened])

  const openProject = useCallback(async () => {
    setState((s) => ({ ...s, busy: true, error: null }))
    try {
      const result = await window.api.project.open()
      if (result) applyOpened(result)
      else setState((s) => ({ ...s, busy: false }))
    } catch (err) {
      setState((s) => ({ ...s, busy: false, error: errorMessage(err) }))
    }
  }, [applyOpened])

  const openProjectByPath = useCallback(
    async (path: string) => {
      setState((s) => ({ ...s, busy: true, error: null }))
      try {
        applyOpened(await window.api.project.openPath(path))
      } catch (err) {
        setState((s) => ({ ...s, busy: false, error: errorMessage(err) }))
      }
    },
    [applyOpened]
  )

  // Open a project on OS request (.bookproj association / launch argument).
  useEffect(
    () => window.api.app.onOpenProject((path) => void openProjectByPath(path)),
    [openProjectByPath]
  )

  const closeProject = useCallback(() => {
    const path = stateRef.current.projectPath
    // Pending edits are written before the on-close snapshot copies the files:
    // flushAll starts every write before the state reset below unmounts the
    // editor. The state is reset right away, so the banner is the only way a
    // failed on-close snapshot can be reported at all.
    const flushed = flushAll()
    if (path) {
      void flushed
        .then(() => window.api.backup.projectClosing(path))
        .catch(reportBackupError)
    }
    localStorage.removeItem(LAST_PROJECT_KEY)
    setState(INITIAL_STATE)
  }, [reportBackupError])

  const restoreBackup = useCallback(async (id: string): Promise<void> => {
    const path = stateRef.current.projectPath
    if (!path) return
    try {
      // Reset the active document and flush pending autosaves BEFORE the
      // restore — otherwise the editor's debounce timer could fire after the
      // files are replaced and overwrite the restored state with old content.
      setState((s) => ({ ...s, activeDocId: null }))
      await flushAll()
      const manifest = await window.api.backup.restore(path, id)
      setState((s) => ({ ...s, manifest, activeDocId: null }))
    } catch (err) {
      setState((s) => ({ ...s, error: errorMessage(err) }))
    }
  }, [])

  const selectDocument = useCallback((nodeId: string) => {
    const path = stateRef.current.projectPath
    if (path) localStorage.setItem(lastDocKey(path), nodeId)
    // Selecting a document exits the combined view and the board.
    setState((s) => ({ ...s, activeDocId: nodeId, combinedScope: null, boardScope: null }))
  }, [])

  const showCombined = useCallback((scope: CombinedScope) => {
    setState((s) => ({ ...s, combinedScope: scope, boardScope: null }))
  }, [])

  const showBoard = useCallback((scope: CombinedScope) => {
    setState((s) => ({ ...s, boardScope: scope, combinedScope: null }))
  }, [])

  const closeBoard = useCallback(() => {
    setState((s) => ({ ...s, boardScope: null }))
  }, [])

  const setSynopsis = useCallback(async (nodeId: string, synopsis: string): Promise<void> => {
    const path = stateRef.current.projectPath
    if (!path) return
    try {
      const manifest = await window.api.tree.setSynopsis(path, nodeId, synopsis)
      setState((s) => ({ ...s, manifest }))
    } catch (err) {
      setState((s) => ({ ...s, error: errorMessage(err) }))
    }
  }, [])

  const closeCombined = useCallback(() => {
    setState((s) => ({ ...s, combinedScope: null }))
  }, [])

  const saveManifest = useCallback(async (manifest: ProjectManifest) => {
    const path = stateRef.current.projectPath
    if (!path) return
    setState((s) => ({ ...s, manifest }))
    try {
      const saved = await window.api.project.save(path, manifest)
      setState((s) => ({ ...s, manifest: saved }))
    } catch (err) {
      setState((s) => ({ ...s, error: errorMessage(err) }))
    }
  }, [])

  const updateSettings = useCallback(
    async (partial: Partial<ProjectSettings>): Promise<void> => {
      const current = stateRef.current.manifest
      if (!current) return
      await saveManifest({ ...current, settings: { ...current.settings, ...partial } })
    },
    [saveManifest]
  )

  const clearError = useCallback(() => setState((s) => ({ ...s, error: null })), [])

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
        const title = type === 'folder' ? tGlobal('tree.newFolder') : tGlobal('tree.newDocument')
        const { manifest, nodeId } = await window.api.tree.create(
          path,
          parentId,
          type,
          title,
          index
        )
        setState((s) => ({
          ...s,
          manifest,
          activeDocId: type === 'document' ? nodeId : s.activeDocId
        }))
        return nodeId
      } catch (err) {
        setState((s) => ({ ...s, error: errorMessage(err) }))
        return null
      }
    },
    []
  )

  const renameTreeNode = useCallback(async (nodeId: string, title: string): Promise<void> => {
    const path = stateRef.current.projectPath
    if (!path) return
    try {
      const manifest = await window.api.tree.rename(path, nodeId, title)
      setState((s) => ({ ...s, manifest }))
    } catch (err) {
      setState((s) => ({ ...s, error: errorMessage(err) }))
    }
  }, [])

  // The active document may be in the trash now — reset it if it left the tree.
  const applyTreeManifest = useCallback((manifest: ProjectManifest): void => {
    setState((s) => {
      const activeStillExists = s.activeDocId
        ? findNode(manifest.tree, s.activeDocId) !== null
        : false
      return { ...s, manifest, activeDocId: activeStillExists ? s.activeDocId : null }
    })
  }, [])

  const trashNodes = useCallback(
    async (nodeIds: string[]): Promise<void> => {
      const path = stateRef.current.projectPath
      if (!path || nodeIds.length === 0) return
      try {
        applyTreeManifest(await window.api.trash.move(path, nodeIds))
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
      const manifest = await window.api.trash.restore(path, nodeId)
      setState((s) => ({ ...s, manifest }))
    } catch (err) {
      setState((s) => ({ ...s, error: errorMessage(err) }))
    }
  }, [])

  const deleteFromTrash = useCallback(async (nodeId: string): Promise<void> => {
    const path = stateRef.current.projectPath
    if (!path) return
    try {
      const manifest = await window.api.trash.delete(path, nodeId)
      setState((s) => ({ ...s, manifest }))
    } catch (err) {
      setState((s) => ({ ...s, error: errorMessage(err) }))
    }
  }, [])

  const emptyTrash = useCallback(async (): Promise<void> => {
    const path = stateRef.current.projectPath
    if (!path) return
    try {
      const manifest = await window.api.trash.empty(path)
      setState((s) => ({ ...s, manifest }))
    } catch (err) {
      setState((s) => ({ ...s, error: errorMessage(err) }))
    }
  }, [])

  const moveTreeNode = useCallback(
    async (nodeId: string, newParentId: string | null, index: number): Promise<void> => {
      const path = stateRef.current.projectPath
      if (!path) return
      try {
        const manifest = await window.api.tree.move(path, nodeId, newParentId, index)
        setState((s) => ({ ...s, manifest }))
      } catch (err) {
        setState((s) => ({ ...s, error: errorMessage(err) }))
      }
    },
    []
  )

  const duplicateTreeNode = useCallback(async (nodeId: string): Promise<string | null> => {
    const path = stateRef.current.projectPath
    if (!path) return null
    try {
      // The copy is made from the files on disk: write the last edits first.
      await flushAll()
      const { manifest, nodeId: newId } = await window.api.tree.duplicate(path, nodeId)
      setState((s) => ({ ...s, manifest }))
      return newId
    } catch (err) {
      setState((s) => ({ ...s, error: errorMessage(err) }))
      return null
    }
  }, [])

  const value = useMemo<ProjectContextValue>(
    () => ({
      ...state,
      createProject,
      openProject,
      openProjectByPath,
      closeProject,
      selectDocument,
      saveManifest,
      updateSettings,
      clearError,
      reportBackupError,
      createTreeNode,
      renameTreeNode,
      trashNodes,
      restoreFromTrash,
      deleteFromTrash,
      emptyTrash,
      moveTreeNode,
      duplicateTreeNode,
      restoreBackup,
      bumpDocVersion,
      showCombined,
      closeCombined,
      showBoard,
      closeBoard,
      setSynopsis
    }),
    [
      state,
      createProject,
      openProject,
      openProjectByPath,
      closeProject,
      selectDocument,
      saveManifest,
      updateSettings,
      clearError,
      reportBackupError,
      createTreeNode,
      renameTreeNode,
      trashNodes,
      restoreFromTrash,
      deleteFromTrash,
      emptyTrash,
      moveTreeNode,
      duplicateTreeNode,
      restoreBackup,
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
