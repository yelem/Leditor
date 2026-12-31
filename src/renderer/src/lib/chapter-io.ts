import type { Node as PMNode } from '@tiptap/pm/model'
import type { DocumentContent } from '@shared/project-types'
import { registerFlusher, registerUnsaved } from './flush-registry'
import { createWriteQueue } from './write-queue'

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
}

const keyOf = (path: string, docId: string): string => `${path}\n${docId}`

const queue = createWriteQueue<PMNode>((key, doc) => {
  const at = key.lastIndexOf('\n')
  return window.api.document.save(key.slice(0, at), key.slice(at + 1), doc.toJSON() as DocumentContent)
})

/** Save a chapter; rejects when the write failed (it is retried by itself). */
export const writeChapter = (edit: ChapterEdit): Promise<void> => queue.save(keyOf(edit.path, edit.docId), edit.doc)

export async function readChapter(path: string, docId: string): Promise<DocumentContent | null> {
  const key = keyOf(path, docId)
  await queue.settled(key)
  const kept = queue.waiting(key)
  return kept ? (kept.toJSON() as DocumentContent) : window.api.document.load(path, docId)
}

/** Some chapter, open or not, has text that is not on the disk. */
export const chaptersUnsaved = queue.unsaved

/** Some chapter, open or not, could not be written. */
export const chaptersFailing = queue.failing

/** Told about every write of a chapter, retries included. */
export const onChapterWritten = (fn: (key: string, ok: boolean, error?: unknown) => void): (() => void) => queue.subscribe(fn)

/** The files are about to be replaced from a backup: no retry may touch them. */
export const takeUnwritten = queue.take
/** The backup was not restored after all: what was taken is still to be written. */
export const putBackUnwritten = queue.putBack

// A pane that has just closed is no longer registered, its text still counts.
registerFlusher(queue.retry)
registerUnsaved(queue.unsaved)
