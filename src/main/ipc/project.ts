/**
 * IPC handlers for project and document operations.
 *
 * The command-intake layer: validates input, shows dialogs, calls the storage
 * service and applies the domain model. Business logic and disk access live
 * in services/domain.
 */

import { app, dialog, ipcMain, type BrowserWindow } from 'electron'
import { basename } from 'node:path'
import {
  type DocumentContent,
  type NodeType,
  type OpenProjectResult,
  type ProjectManifest,
  type ProjectSettings,
  type ProjectStats,
  type TreeNode,
  PROJECT_EXTENSION,
  createEmptyDocument
} from '@shared/project-types'
import { getSettings } from '../services/settings'
import {
  documentStats,
  documentStatsMap,
  projectStats,
  rememberDocumentStats
} from '../services/doc-stats'
import { searchProject } from '../services/project-search'
import { readWritingLog, recordSave } from '../services/writing-log'
import { countDocument } from '@shared/document-text'
import type { ProjectSearchResult } from '@shared/search-types'
import type { ProjectStatsReport } from '@shared/stats-types'
import { IpcChannels, type CreateNodeResult, type ImportResult } from '@shared/ipc-contract'
import { buildImportTree, cleanTitle } from '../domain/import-tree'
import {
  collectDocumentIds,
  collectNodeIds,
  createNewManifest,
  createNode,
  duplicateNode,
  emptyTrash,
  findNode,
  insertNode,
  locateNode,
  moveNodes,
  pairNodeIds,
  removeFromTrash,
  removeNode,
  renameNode,
  restoreFromTrash,
  setNodeSynopsis,
  trashNodes
} from '../domain/project-model'
import {
  createProject,
  deleteCanvas,
  deleteCardsOf,
  deleteChat,
  deleteDocument,
  deleteNote,
  readCanvas,
  documentFilePath,
  readDocument,
  readManifest,
  cardsPath,
  writeCanvas,
  writeDocument,
  writeManifest
} from '../services/storage'
import { withLock } from '../services/lock'
import { projectsReachable } from '../services/reachable'
import { forgetFile, noteRead } from '../services/outside-changes'
import { saveOver } from './save-over'
import { finishRestore } from '../services/backup'
import { cardsLock } from './canvas'
import { saveImage } from '../services/images'
import type { SavedImage } from '@shared/image-types'
import { assertProject, rememberProject, rememberUnreadable } from '../services/allowed-paths'
import { tMain } from '../i18n'

/** Delete the files of everything in the subtrees: they are gone for good. */
async function eraseSubtrees(projectPath: string, roots: TreeNode[]): Promise<void> {
  for (const docId of collectDocumentIds(roots)) {
    await deleteDocument(projectPath, docId)
    await deleteNote(projectPath, docId)
  }
  for (const canvasId of collectNodeIds(roots, 'canvas')) await deleteCanvas(projectPath, canvasId)
  const folders = collectNodeIds(roots, 'folder')
  for (const folderId of folders) await deleteChat(projectPath, folderId)
  if (folders.length > 0) {
    // Best effort: the tree is saved already, a damaged cards file is not a
    // reason to fail the deletion.
    await withLock(cardsLock(projectPath), () => deleteCardsOf(projectPath, folders)).catch(() => undefined)
    forgetFile(cardsPath(projectPath))
  }
}

/** Read a project that is being opened. */
async function openProject(projectPath: string): Promise<OpenProjectResult> {
  try {
    await finishRestore(projectPath)
    const manifest = await readManifest(projectPath)
    rememberProject(projectPath)
    return { projectPath, manifest }
  } catch (error) {
    rememberUnreadable(projectPath)
    throw error
  }
}

/** Ensures the .bookproj extension on the path and derives the project title. */
function normalizeProjectPath(rawPath: string): { projectPath: string; title: string } {
  const projectPath = rawPath.endsWith(PROJECT_EXTENSION)
    ? rawPath
    : `${rawPath}${PROJECT_EXTENSION}`
  const title = basename(projectPath, PROJECT_EXTENSION)
  return { projectPath, title }
}

export function registerProjectIpc(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle(IpcChannels.projectCreate, async (_event, forBook?: unknown): Promise<OpenProjectResult | null> => {
    const win = getWindow()
    // The name of an imported book as a file name.
    const book =
      typeof forBook === 'string'
        ? forBook.replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '').slice(0, 80).trim()
        : ''
    const options = {
      title: tMain('main.dlgCreateProject'),
      buttonLabel: tMain('main.dlgCreate'),
      defaultPath: `${app.getPath('documents')}/${book || tMain('main.dlgDefaultProjectName')}${PROJECT_EXTENSION}`,
      filters: [{ name: tMain('main.dlgProjectFilter'), extensions: ['bookproj'] }]
    }
    const result = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null

    const { projectPath, title } = normalizeProjectPath(result.filePath)
    const settings = await getSettings()
    const manifest = createNewManifest(title, settings.defaults, {
      chapter: tMain('main.chapter1'),
      part: tMain('main.part1')
    })
    if (forBook !== undefined) manifest.tree = []
    await createProject(projectPath, manifest)
    rememberProject(projectPath)
    return { projectPath, manifest }
  })

  ipcMain.handle(IpcChannels.projectOpen, async (): Promise<OpenProjectResult | null> => {
    const win = getWindow()
    const options = {
      title: tMain('main.dlgOpenProject'),
      buttonLabel: tMain('main.dlgOpen'),
      properties: ['openDirectory' as const],
      defaultPath: app.getPath('documents')
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null

    return openProject(result.filePaths[0])
  })

  ipcMain.handle(
    IpcChannels.projectOpenPath,
    async (_event, projectPath: string): Promise<OpenProjectResult> => {
      // The only entry point that takes a path the renderer chose (a recent
      // project, a launch argument). A readable manifest is what admits it.
      return openProject(projectPath)
    }
  )

  ipcMain.handle(IpcChannels.projectReachable, (_event, paths: unknown) => projectsReachable(paths))

  ipcMain.handle(
    IpcChannels.projectSaveSettings,
    // Only what was changed: the tree on the disk may be newer than the one shown.
    async (_event, projectPath: string, changed: Partial<ProjectSettings>): Promise<ProjectManifest> =>
      withLock(assertProject(projectPath), async () => {
        const manifest = await readManifest(projectPath)
        return writeManifest(projectPath, { ...manifest, settings: { ...manifest.settings, ...changed } })
      })
  )

  ipcMain.handle(
    IpcChannels.projectStats,
    async (_event, projectPath: string): Promise<ProjectStats> => {
      const manifest = await readManifest(assertProject(projectPath))
      return projectStats(projectPath, collectDocumentIds(manifest.tree))
    }
  )

  ipcMain.handle(
    IpcChannels.projectStatsReport,
    async (_event, projectPath: string): Promise<ProjectStatsReport> => {
      const manifest = await readManifest(assertProject(projectPath))
      const ids = collectDocumentIds(manifest.tree)
      const perDoc = await documentStatsMap(projectPath, ids)
      const log = await readWritingLog(projectPath)
      // Chapters deleted since stay in the log; they are not shown.
      const docs: ProjectStatsReport['docs'] = {}
      for (const id of ids) if (log.docs?.[id]) docs[id] = log.docs[id]
      return { perDoc, days: log.days, docs }
    }
  )

  ipcMain.handle(
    IpcChannels.projectSearch,
    async (
      _event,
      projectPath: string,
      query: unknown,
      caseSensitive: unknown
    ): Promise<ProjectSearchResult> => {
      const manifest = await readManifest(assertProject(projectPath))
      const q = typeof query === 'string' ? query.slice(0, 500) : ''
      return searchProject(projectPath, collectDocumentIds(manifest.tree), q, caseSensitive === true)
    }
  )

  ipcMain.handle(
    IpcChannels.projectSaveImage,
    (_event, projectPath: string, data: unknown): Promise<SavedImage> =>
      saveImage(assertProject(projectPath), data)
  )

  ipcMain.handle(
    IpcChannels.projectImport,
    (_event, projectPath: string, title: unknown, nodes: unknown): Promise<ImportResult> =>
      withLock(assertProject(projectPath), async () => {
        const untitled = tMain('main.untitled')
        const book = createNode('folder', cleanTitle(title, untitled))
        const { nodes: children, contents } = buildImportTree(nodes, untitled)
        // The texts first: a chapter in the tree always has its file. An
        // import is not writing, so the daily log does not hear of it.
        for (const { id, content } of contents) {
          await writeDocument(projectPath, id, content)
          await rememberDocumentStats(projectPath, id, content)
        }
        const manifest = await readManifest(projectPath)
        const tree = insertNode(manifest.tree, { ...book, children }, null)
        const saved = await writeManifest(projectPath, { ...manifest, tree })
        return { manifest: saved, bookId: book.id, firstDocId: contents[0]?.id ?? null }
      })
  )

  ipcMain.handle(
    IpcChannels.documentLoad,
    async (_event, projectPath: string, nodeId: string): Promise<DocumentContent | null> => {
      await noteRead(documentFilePath(assertProject(projectPath), nodeId))
      return readDocument(projectPath, nodeId)
    }
  )

  ipcMain.handle(
    IpcChannels.documentSave,
    async (
      event,
      projectPath: string,
      nodeId: string,
      content: DocumentContent
    ): Promise<void> => {
      // Serialized per document: two saves of the same chapter in flight
      // (a debounce flush and a chapter switch) must land in the order they
      // were sent — otherwise the older content could be renamed in last.
      const key = `${assertProject(projectPath)}\u0000doc\u0000${nodeId}`
      await withLock(key, async () => {
        // The count before this save, for the daily writing log.
        const before = await documentStats(projectPath, nodeId).catch(() => null)
        await saveOver(event, projectPath, documentFilePath(projectPath, nodeId), nodeId, () =>
          writeDocument(projectPath, nodeId, content)
        )
        await rememberDocumentStats(projectPath, nodeId, content)
        // Statistics must never make a save fail.
        await recordSave(projectPath, nodeId, before ?? { words: 0, chars: 0 }, countDocument(content)).catch(
          () => undefined
        )
      })
    }
  )

  // --- Tree mutations: read the manifest from disk, apply the domain function,
  // save, sync content files, return the new manifest. ---

  ipcMain.handle(
    IpcChannels.treeCreate,
    async (
      _event,
      projectPath: string,
      parentId: string | null,
      type: NodeType,
      title: string,
      index?: number
    ): Promise<CreateNodeResult> =>
      withLock(assertProject(projectPath), async () => {
        const manifest = await readManifest(projectPath)
        const node = createNode(type, title)
        const tree = insertNode(manifest.tree, node, parentId, index)
        // The file first: a chapter in the tree always has one.
        if (type === 'document') {
          await writeDocument(projectPath, node.id, createEmptyDocument())
        }
        const saved = await writeManifest(projectPath, { ...manifest, tree })
        return { manifest: saved, nodeId: node.id }
      })
  )

  ipcMain.handle(
    IpcChannels.treeRename,
    async (_event, projectPath: string, nodeId: string, title: string): Promise<ProjectManifest> =>
      withLock(assertProject(projectPath), async () => {
        const manifest = await readManifest(projectPath)
        const tree = renameNode(manifest.tree, nodeId, title)
        return writeManifest(projectPath, { ...manifest, tree })
      })
  )

  ipcMain.handle(
    IpcChannels.treeSynopsis,
    async (_event, projectPath: string, nodeId: string, synopsis: unknown): Promise<ProjectManifest> =>
      withLock(assertProject(projectPath), async () => {
        const manifest = await readManifest(projectPath)
        const text = typeof synopsis === 'string' ? synopsis.trim().slice(0, 4000) : ''
        const tree = setNodeSynopsis(manifest.tree, nodeId, text)
        return writeManifest(projectPath, { ...manifest, tree })
      })
  )

  ipcMain.handle(
    IpcChannels.treeRemove,
    async (_event, projectPath: string, nodeId: string): Promise<ProjectManifest> =>
      withLock(assertProject(projectPath), async () => {
        const manifest = await readManifest(projectPath)
        const { tree, removed } = removeNode(manifest.tree, nodeId)
        const saved = await writeManifest(projectPath, { ...manifest, tree })
        if (removed) await eraseSubtrees(projectPath, [removed])
        return saved
      })
  )

  ipcMain.handle(
    IpcChannels.treeMove,
    async (
      _event,
      projectPath: string,
      nodeIds: string[],
      newParentId: string | null,
      index: number
    ): Promise<ProjectManifest> =>
      withLock(assertProject(projectPath), async () => {
        const manifest = await readManifest(projectPath)
        const tree = moveNodes(manifest.tree, nodeIds, newParentId, index)
        return writeManifest(projectPath, { ...manifest, tree })
      })
  )

  ipcMain.handle(
    IpcChannels.treeDuplicate,
    async (_event, projectPath: string, nodeId: string): Promise<CreateNodeResult> =>
      withLock(assertProject(projectPath), async () => {
        const manifest = await readManifest(projectPath)
        const original = findNode(manifest.tree, nodeId)
        if (!original) {
          throw new Error(tMain('main.errNodeNotFound'))
        }
        const copy = duplicateNode(original)
        const loc =
          locateNode(manifest.tree, nodeId) ?? { parentId: null, index: manifest.tree.length - 1 }
        const tree = insertNode(manifest.tree, copy, loc.parentId, loc.index + 1)

        // The contents first: a copy that could not be finished must not show
        // up in the tree. A chapter without a file is not copied as an empty one.
        for (const [fromId, toId] of pairNodeIds(original, copy, 'document')) {
          const content = await readDocument(projectPath, fromId)
          if (!content) throw new Error(tMain('main.errNodeNotFound'))
          await writeDocument(projectPath, toId, content)
        }
        for (const [fromId, toId] of pairNodeIds(original, copy, 'canvas')) {
          await writeCanvas(projectPath, toId, await readCanvas(projectPath, fromId))
        }
        const saved = await writeManifest(projectPath, { ...manifest, tree })
        return { manifest: saved, nodeId: copy.id }
      })
  )

  // --- Trash ---

  ipcMain.handle(
    IpcChannels.trashMove,
    async (_event, projectPath: string, nodeIds: string[]): Promise<ProjectManifest> =>
      withLock(assertProject(projectPath), async () => {
        const manifest = await readManifest(projectPath)
        // Files are NOT touched — they are needed for restoration.
        return writeManifest(projectPath, trashNodes(manifest, nodeIds))
      })
  )

  ipcMain.handle(
    IpcChannels.trashRestore,
    async (_event, projectPath: string, nodeId: string): Promise<ProjectManifest> =>
      withLock(assertProject(projectPath), async () => {
        const manifest = await readManifest(projectPath)
        return writeManifest(projectPath, restoreFromTrash(manifest, nodeId))
      })
  )

  ipcMain.handle(
    IpcChannels.trashDelete,
    async (_event, projectPath: string, nodeId: string): Promise<ProjectManifest> =>
      withLock(assertProject(projectPath), async () => {
        const manifest = await readManifest(projectPath)
        const { manifest: next, removed } = removeFromTrash(manifest, nodeId)
        const saved = await writeManifest(projectPath, next)
        if (removed) await eraseSubtrees(projectPath, [removed])
        return saved
      })
  )

  ipcMain.handle(
    IpcChannels.trashEmpty,
    async (_event, projectPath: string): Promise<ProjectManifest> =>
      withLock(assertProject(projectPath), async () => {
        const manifest = await readManifest(projectPath)
        const { manifest: next, removed } = emptyTrash(manifest)
        const saved = await writeManifest(projectPath, next)
        await eraseSubtrees(projectPath, removed)
        return saved
      })
  )
}
