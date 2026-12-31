/**
 * On-disk project storage layer.
 *
 * A project is a `*.bookproj` folder. All writes are atomic: data goes to a
 * temp file which is then renamed over the target, so a crash mid-write
 * cannot corrupt the existing file.
 */

import { type ProjectChatContext, sanitizeChatContext } from '@shared/context-selection'
import {
  type CanvasDoc,
  type CanvasItem,
  type CanvasPlace,
  CANVAS_VERSION,
  MAX_CANVAS_ITEMS,
  sanitizeItems
} from '@shared/canvas-types'
import { type CardPlaces, type ProjectCards, CARDS_VERSION, defaultCards, sanitizeCards } from '@shared/card-types'
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import {
  type DocumentContent,
  type ProjectManifest,
  type TreeNode,
  CANVASES_DIRNAME,
  CARDS_FILENAME,
  CHAT_CONTEXT_FILENAME,
  CONTENT_DIRNAME,
  DEFAULT_PROJECT_SETTINGS,
  MANIFEST_FILENAME,
  NOTES_DIRNAME,
  PROJECT_EXTENSION,
  SCHEMA_VERSION,
  BACKUPS_DIRNAME,
  createEmptyDocument
} from '@shared/project-types'
import { collectDocumentIds } from '../domain/project-model'
import { tMain } from '../i18n'

/** Rename, given time: an antivirus or a cloud program may hold a file for a moment. */
export async function move(from: string, to: string, attempts = 10): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fs.rename(from, to)
    } catch (error) {
      const { code = '' } = error as NodeJS.ErrnoException
      if (attempt >= attempts || !['EPERM', 'EBUSY', 'EACCES'].includes(code)) throw error
      await new Promise((resolve) => setTimeout(resolve, 50 + attempt * 50))
    }
  }
}

/** Atomic JSON write: temp file in the same folder + rename over the target. */
export async function atomicWriteJson(
  filePath: string,
  data: unknown,
  indent = 2
): Promise<void> {
  const dir = dirname(filePath)
  await fs.mkdir(dir, { recursive: true })
  const tmpPath = join(dir, `.${basename(filePath)}.${randomUUID()}.tmp`)
  try {
    // fsync before rename: without it, after a power failure the rename may
    // survive the reboot while the data does not (leaving an empty file).
    const handle = await fs.open(tmpPath, 'w')
    try {
      await handle.writeFile(JSON.stringify(data, null, indent), 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    // fs.rename replaces an existing file atomically on Windows and POSIX.
    await move(tmpPath, filePath, 4)
  } catch (error) {
    await fs.rm(tmpPath, { force: true }).catch(() => undefined)
    throw error
  }
}

/**
 * Node id that is safe to use as a file name. Nodes are created with
 * randomUUID, but the id arrives from the renderer — validate the format to
 * rule out escaping the project folder (../, slashes, dots).
 */
function safeNodeId(nodeId: string): string {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(nodeId)) {
    throw new Error(tMain('main.errBadNodeId', { id: JSON.stringify(nodeId).slice(0, 80) }))
  }
  return nodeId
}

async function readJson<T>(filePath: string): Promise<T> {
  const raw = await fs.readFile(filePath, 'utf8')
  return JSON.parse(raw) as T
}

/** Only "there is no such file" is a no; a file that cannot be reached is an error. */
export async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

const manifestPath = (projectPath: string): string => join(projectPath, MANIFEST_FILENAME)
/**
 * Write a file of a project. The project has to be there: writing makes the
 * folders it needs, so the text of a book renamed or moved meanwhile would go
 * into a new, empty folder at the old place and look saved.
 */
export async function writeInProject(projectPath: string, file: string, data: unknown, indent = 2): Promise<void> {
  await assertThere(projectPath)
  await atomicWriteJson(file, data, indent)
}

/** Fails when the project folder is not where it was opened. */
export async function assertThere(projectPath: string): Promise<void> {
  if (!(await pathExists(manifestPath(projectPath)))) throw new Error(tMain('main.errProjectGone', { path: projectPath }))
}

const contentDir = (projectPath: string): string => join(projectPath, CONTENT_DIRNAME)
const documentPath = (projectPath: string, nodeId: string): string =>
  join(contentDir(projectPath), `${safeNodeId(nodeId)}.json`)

/** Path of a document's content file (node id validated). */
export const documentFilePath = documentPath

/**
 * Create a new project on disk: folder structure, manifest, and empty content
 * files for every document node of the starter tree.
 */
export async function createProject(
  projectPath: string,
  manifest: ProjectManifest
): Promise<void> {
  // Whatever the dialog allowed: a book that is there is never written over.
  if (await pathExists(manifestPath(projectPath))) {
    throw new Error(tMain('main.errProjectExists', { name: basename(projectPath) }))
  }
  await fs.mkdir(projectPath, { recursive: true })
  await fs.mkdir(contentDir(projectPath), { recursive: true })
  await fs.mkdir(join(projectPath, BACKUPS_DIRNAME), { recursive: true })

  await atomicWriteJson(manifestPath(projectPath), manifest)

  for (const docId of collectDocumentIds(manifest.tree)) {
    await atomicWriteJson(documentPath(projectPath, docId), createEmptyDocument())
  }
}

const NODE_TYPES: unknown[] = ['folder', 'document', 'canvas']

/**
 * Check nodes read from a file. What is only missing is filled in; a node that
 * cannot be told is an error, leaving it out would lose a chapter.
 */
function checkNodes(nodes: unknown[]): void {
  for (const raw of nodes) {
    const node = raw as Partial<TreeNode> | null
    if (!node || typeof node !== 'object' || typeof node.id !== 'string' || !NODE_TYPES.includes(node.type)) {
      throw new Error(tMain('main.errCorruptTree'))
    }
    if (typeof node.title !== 'string') node.title = ''
    if (typeof node.synopsis !== 'string') delete node.synopsis
    if (!Array.isArray(node.children)) node.children = []
    checkNodes(node.children)
  }
}

/** Read and validate the project manifest. */
export async function readManifest(projectPath: string): Promise<ProjectManifest> {
  const file = manifestPath(projectPath)
  if (!(await pathExists(file))) {
    throw new Error(tMain((await pathExists(projectPath)) ? 'main.errNotProject' : 'main.errFolderNotFound'))
  }

  const manifest = await readJson<ProjectManifest>(file).catch((error: unknown) => {
    throw error instanceof SyntaxError ? new Error(tMain('main.errCorruptManifest')) : error
  })

  if (typeof manifest?.schemaVersion !== 'number') {
    throw new Error(tMain('main.errCorruptManifest'))
  }
  if (manifest.schemaVersion > SCHEMA_VERSION) {
    throw new Error(tMain('main.errNewerProject', { v: manifest.schemaVersion }))
  }
  if (!Array.isArray(manifest.tree)) {
    throw new Error(tMain('main.errCorruptTree'))
  }
  // Older projects may lack the trash field.
  if (!Array.isArray(manifest.trash)) {
    manifest.trash = []
  }
  checkNodes(manifest.tree)
  if (manifest.trash.some((item) => !item || typeof item !== 'object')) throw new Error(tMain('main.errCorruptTree'))
  checkNodes(manifest.trash.map((item) => item.node))
  if (typeof manifest.title !== 'string') manifest.title = basename(projectPath, PROJECT_EXTENSION)
  if (!manifest.settings || typeof manifest.settings !== 'object') manifest.settings = { ...DEFAULT_PROJECT_SETTINGS }

  return manifest
}

/** Write the manifest, refreshing the modification timestamp. */
export async function writeManifest(
  projectPath: string,
  manifest: ProjectManifest
): Promise<ProjectManifest> {
  const updated: ProjectManifest = { ...manifest, updatedAt: new Date().toISOString() }
  await writeInProject(projectPath, manifestPath(projectPath), updated)
  return updated
}

/** Read document contents. Returns null if the file does not exist yet. */
export async function readDocument(
  projectPath: string,
  nodeId: string
): Promise<DocumentContent | null> {
  const file = documentPath(projectPath, nodeId)
  if (!(await pathExists(file))) return null
  return readJson<DocumentContent>(file)
}

/** Write document contents atomically. */
export async function writeDocument(
  projectPath: string,
  nodeId: string,
  content: DocumentContent
): Promise<void> {
  await writeInProject(projectPath, documentPath(projectPath, nodeId), content)
}

/** Delete a document's content file (e.g. when the node is removed). */
export async function deleteDocument(projectPath: string, nodeId: string): Promise<void> {
  await fs.rm(documentPath(projectPath, nodeId), { force: true })
}

// --- Chapter notes (notes/<id>.json) ---

export const notePath = (projectPath: string, nodeId: string): string =>
  join(projectPath, NOTES_DIRNAME, `${safeNodeId(nodeId)}.json`)

/** Read a chapter note (or an empty string). A damaged one is an error, as with canvases. */
export async function readNote(projectPath: string, nodeId: string): Promise<string> {
  const file = notePath(projectPath, nodeId)
  if (!(await pathExists(file))) return ''
  const data = await readJson<unknown>(file)
  if (typeof data !== 'string') throw new Error('Not a note')
  return data
}

/** Write a chapter note. */
export async function writeNote(projectPath: string, nodeId: string, text: string): Promise<void> {
  await writeInProject(projectPath, notePath(projectPath, nodeId), text)
}

/** Delete a chapter note (when the node is removed). */
export async function deleteNote(projectPath: string, nodeId: string): Promise<void> {
  await fs.rm(notePath(projectPath, nodeId), { force: true })
}

// --- Canvases (canvases/<id>.json) and story cards (cards.json) ---

export const canvasPath = (projectPath: string, nodeId: string): string =>
  join(projectPath, CANVASES_DIRNAME, `${safeNodeId(nodeId)}.json`)
export const cardsPath = (projectPath: string): string => join(projectPath, CARDS_FILENAME)

/** A file written by a later version may hold what this one would lose. */
function assertVersion(data: { version?: unknown }, known: number): void {
  if (typeof data?.version === 'number' && data.version > known) {
    throw new Error(tMain('main.errNewerProject', { v: data.version }))
  }
}

/**
 * Read a canvas; one that has no file yet is empty. A damaged file is an
 * error: shown as an empty canvas, it would be overwritten by the next save.
 */
export async function readCanvas(projectPath: string, nodeId: string): Promise<CanvasItem[]> {
  const file = canvasPath(projectPath, nodeId)
  if (!(await pathExists(file))) return []
  const data = await readJson<CanvasDoc>(file)
  assertVersion(data, CANVAS_VERSION)
  return sanitizeItems(data?.items)
}

/** Write a canvas atomically. */
export async function writeCanvas(
  projectPath: string,
  nodeId: string,
  items: unknown
): Promise<void> {
  // Refused rather than cut: the end of the list is what was drawn last.
  if (!Array.isArray(items) || items.length > MAX_CANVAS_ITEMS) throw new Error('Canvas is too large')
  const data: CanvasDoc = { version: CANVAS_VERSION, items: sanitizeItems(items) }
  // Unindented: a drawing is thousands of values nobody reads as text.
  await writeInProject(projectPath, canvasPath(projectPath, nodeId), data, 0)
}

/** Delete a canvas file (when the node is removed). */
export async function deleteCanvas(projectPath: string, nodeId: string): Promise<void> {
  await fs.rm(canvasPath(projectPath, nodeId), { force: true })
}

/** Where a card or a chapter is put, on the given canvases. */
export async function findOnCanvases(
  projectPath: string,
  canvasIds: string[],
  targetId: string
): Promise<CanvasPlace[]> {
  const places: CanvasPlace[] = []
  for (const canvasId of canvasIds) {
    // An unreadable canvas must not hide the others.
    const items = await readCanvas(projectPath, canvasId).catch(() => [])
    const item = items.find(
      (i) =>
        (i.type === 'card' && i.cardId === targetId) || (i.type === 'chapter' && i.docId === targetId)
    )
    if (item) places.push({ canvasId, itemId: item.id })
  }
  return places
}

/** Which cards are on each of the canvases. */
export async function cardsOnCanvases(projectPath: string, canvasIds: string[]): Promise<CardPlaces> {
  const places: CardPlaces = {}
  for (const id of canvasIds) {
    // An unreadable canvas must not hide the others.
    const items = await readCanvas(projectPath, id).catch(() => [])
    places[id] = [...new Set(items.flatMap((i) => (i.type === 'card' ? [i.cardId] : [])))]
  }
  return places
}

/** Read the story cards; a project without any has the default setup. */
export async function readCards(projectPath: string): Promise<ProjectCards> {
  const file = cardsPath(projectPath)
  if (!(await pathExists(file))) return defaultCards()
  const data = await readJson<ProjectCards>(file)
  assertVersion(data, CARDS_VERSION)
  return sanitizeCards(data)
}

/** Write the story cards. */
export async function writeCards(projectPath: string, cards: unknown): Promise<void> {
  await writeInProject(projectPath, cardsPath(projectPath), sanitizeCards(cards))
}

/** Delete the cards of folders that are removed for good. */
export async function deleteCardsOf(projectPath: string, folderIds: string[]): Promise<void> {
  if (!(await pathExists(cardsPath(projectPath)))) return
  const data = await readCards(projectPath)
  const cards = data.cards.filter((c) => !c.workId || !folderIds.includes(c.workId))
  if (cards.length < data.cards.length) await writeCards(projectPath, { ...data, cards })
}

// --- Chat history and the summaries cache ---

/** Conversations with the assistant, one file per work (top-level folder). */
const chatsDir = (projectPath: string): string => join(projectPath, 'chats')
/** An empty work id — chapters outside any folder. */
const chatPath = (projectPath: string, workId: string): string =>
  join(chatsDir(projectPath), `${workId ? safeNodeId(workId) : 'loose'}.json`)
/** The one conversation of the whole project, as kept up to 1.0.39. */
const sharedChatPath = (projectPath: string): string => join(projectPath, 'chat.json')
const summariesPath = (projectPath: string): string => join(projectPath, 'summaries.json')
const chatContextPath = (projectPath: string): string => join(projectPath, CHAT_CONTEXT_FILENAME)

/**
 * Read the conversation of a work (or an empty one). Until any work has its
 * own, the project's shared history from before is offered in all of them: it
 * stays with the one where it is continued. Its file is left as it was.
 */
export async function readChat(projectPath: string, workId: string): Promise<unknown[]> {
  const own = chatPath(projectPath, workId)
  const file = (await pathExists(chatsDir(projectPath))) ? own : sharedChatPath(projectPath)
  if (!(await pathExists(file))) return []
  try {
    const data = await readJson<unknown>(file)
    return Array.isArray(data) ? data : []
  } catch {
    return []
  }
}

/** Write the conversation of a work. */
export async function writeChat(
  projectPath: string,
  workId: string,
  messages: unknown[]
): Promise<void> {
  await writeInProject(projectPath, chatPath(projectPath, workId), messages)
}

/** Delete the conversation of a work (when its folder is removed). */
export async function deleteChat(projectPath: string, workId: string): Promise<void> {
  await fs.rm(chatPath(projectPath, workId), { force: true })
}

/** Read the summaries cache (docId → text). */
export async function readSummaries(projectPath: string): Promise<Record<string, string>> {
  const file = summariesPath(projectPath)
  if (!(await pathExists(file))) return {}
  try {
    const data = await readJson<Record<string, string>>(file)
    return data && typeof data === 'object' ? data : {}
  } catch {
    return {}
  }
}

/** Write the summaries cache. */
export async function writeSummaries(
  projectPath: string,
  summaries: Record<string, string>
): Promise<void> {
  await writeInProject(projectPath, summariesPath(projectPath), summaries)
}

/** Read the assistant's settings: attached chapters and instructions. */
export async function readChatContext(projectPath: string): Promise<ProjectChatContext> {
  const file = chatContextPath(projectPath)
  if (!(await pathExists(file))) return sanitizeChatContext(null)
  try {
    return sanitizeChatContext(await readJson<unknown>(file))
  } catch {
    return sanitizeChatContext(null)
  }
}

/** Write the assistant's settings. */
export async function writeChatContext(
  projectPath: string,
  context: ProjectChatContext
): Promise<void> {
  await writeInProject(projectPath, chatContextPath(projectPath), sanitizeChatContext(context))
}
