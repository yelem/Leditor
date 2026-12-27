import type { Node as PMNode } from '@tiptap/pm/model'
import type { DocumentContent } from '@shared/project-types'
import { registerFlusher } from './flush-registry'

/**
 * Reading and writing chapter files for the editor panes.
 *
 * A chapter closed in one pane can be opened in another at once, while its last
 * edits are still being written, or could not be written at all. So writes of a
 * chapter go one after another, a read waits for them, and text that did not
 * get to the disk is handed over instead of the older file.
 */

/** Edits of one chapter that are to be saved. */
export interface ChapterEdit {
  path: string
  docId: string
  doc: PMNode
  /** Set when a write failed: this is a retry, dropped if it is outdated. */
  failed?: boolean
}

const keyOf = (path: string, docId: string): string => `${path}\n${docId}`

/** The write under way, by chapter. */
const writes = new Map<string, Promise<void>>()
/** The newest text of a chapter until it is on the disk. */
const unwritten = new Map<string, PMNode>()

/** Save a chapter; rejects when the write failed. */
export async function writeChapter(edit: ChapterEdit): Promise<void> {
  const key = keyOf(edit.path, edit.docId)
  if (edit.failed && unwritten.get(key) !== edit.doc) return
  unwritten.set(key, edit.doc)
  const write = async (): Promise<void> => {
    // Newer text came while this one was waiting, and is written after it.
    if (unwritten.get(key) !== edit.doc) return
    await window.api.document.save(edit.path, edit.docId, edit.doc.toJSON() as DocumentContent)
    if (unwritten.get(key) === edit.doc) unwritten.delete(key)
  }
  const before = writes.get(key)
  const current = before ? before.catch(() => undefined).then(write) : write()
  writes.set(key, current)
  try {
    await current
  } catch (err) {
    edit.failed = true
    throw err
  } finally {
    if (writes.get(key) === current) writes.delete(key)
  }
}

export async function readChapter(path: string, docId: string): Promise<DocumentContent | null> {
  const key = keyOf(path, docId)
  await writes.get(key)?.catch(() => undefined)
  const kept = unwritten.get(key)
  return kept ? (kept.toJSON() as DocumentContent) : window.api.document.load(path, docId)
}

/** The files are about to be replaced from a backup: no retry may touch them. */
export function dropUnwritten(): void {
  unwritten.clear()
}

// A pane that has just closed is no longer registered, its write still counts.
registerFlusher(async () => {
  await Promise.allSettled(writes.values())
})
