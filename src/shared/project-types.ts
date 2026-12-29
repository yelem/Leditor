/**
 * Project domain-model types.
 *
 * These types are the single source of truth for main and renderer. The tree
 * stores only structure and titles; texts live in separate content/<id>.json files.
 */

export const SCHEMA_VERSION = 1

/** Project folder extension. */
export const PROJECT_EXTENSION = '.bookproj'

/** File and subfolder names inside the project folder. */
export const MANIFEST_FILENAME = 'project.json'
export const CONTENT_DIRNAME = 'content'
export const NOTES_DIRNAME = 'notes'
export const BACKUPS_DIRNAME = 'backups'
/** What the assistant is given: picked chapters and the user's instructions. */
export const CHAT_CONTEXT_FILENAME = 'chat-context.json'
/** Canvases, one file per canvas node of the tree (see canvas-types). */
export const CANVASES_DIRNAME = 'canvases'
/** Story cards of the project (see card-types). */
export const CARDS_FILENAME = 'cards.json'
/** Pictures inserted into chapters (content-addressed, never modified). */
export const IMAGES_DIRNAME = 'images'

export type NodeType = 'folder' | 'document' | 'canvas'

/** Project tree node (folder, document or canvas). */
export interface TreeNode {
  id: string
  type: NodeType
  title: string
  children: TreeNode[]
  /** Short summary of a chapter, shown on the card board. */
  synopsis?: string
}

/** A part or a chapter of an imported book, before it has an id. */
export interface ImportNode {
  type: 'folder' | 'document'
  title: string
  children?: ImportNode[]
  content?: DocumentContent
}

/** Writing-area settings specific to the project. */
export interface ProjectSettings {
  fontFamily: string
  fontSize: number
  lineHeight: number
  editorWidth: number
  typewriterMode: boolean
  /** Show the chapter as separate A4-proportioned pages (view only). */
  pageBreaks: boolean
  /** The first line of a paragraph is moved in, as in printed books. */
  firstLineIndent: boolean
  /** Empty space between paragraphs. */
  paragraphSpacing: boolean
  notesFontSize: number
}

/**
 * Trash item: a deleted subtree remembering its original location,
 * so the node can be restored to where it was deleted from.
 */
export interface TrashItem {
  /** The whole deleted subtree (same ids as before deletion). */
  node: TreeNode
  /** Original parent at deletion time (null — root). */
  parentId: string | null
  /** Original index among siblings at deletion time. */
  index: number
  /** When deleted (ISO). */
  deletedAt: string
}

/** Project manifest — the contents of project.json. */
export interface ProjectManifest {
  schemaVersion: number
  title: string
  createdAt: string
  updatedAt: string
  tree: TreeNode[]
  /** Trash: deleted nodes available for restoration. */
  trash: TrashItem[]
  settings: ProjectSettings
}

/**
 * TipTap/ProseMirror document node (minimal typing).
 * The storage format is fixed here; the full node tree is produced by TipTap.
 */
export interface ProseMirrorNode {
  type: string
  attrs?: Record<string, unknown>
  content?: ProseMirrorNode[]
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>
  text?: string
}

/** Contents of one document — a serialized ProseMirror document. */
export interface DocumentContent {
  type: 'doc'
  content: ProseMirrorNode[]
}

export const DEFAULT_PROJECT_SETTINGS: ProjectSettings = {
  fontFamily: 'Georgia',
  fontSize: 18,
  lineHeight: 1.6,
  editorWidth: 700,
  typewriterMode: false,
  pageBreaks: false,
  firstLineIndent: false,
  paragraphSpacing: false,
  notesFontSize: 13
}

/** Empty document — a single paragraph. */
export function createEmptyDocument(): DocumentContent {
  return { type: 'doc', content: [{ type: 'paragraph' }] }
}

/** Result of opening/creating a project, returned from main to the renderer. */
export interface OpenProjectResult {
  projectPath: string
  manifest: ProjectManifest
}

/** Word and character counter. */
export interface ProjectStats {
  words: number
  chars: number
}
