import { registerFlusher, registerUnsaved } from './flush-registry'
import { createWriteQueue } from './write-queue'

/** Reading and writing chapter notes; see write-queue for what happens on failure. */

const keyOf = (path: string, id: string): string => `${path}\n${id}`

const queue = createWriteQueue<string>((key, html) => {
  const at = key.lastIndexOf('\n')
  return window.api.workspace.saveNote(key.slice(0, at), key.slice(at + 1), html)
})

export const writeNote = (path: string, id: string, html: string): Promise<void> => queue.save(keyOf(path, id), html)

export async function readNote(path: string, id: string): Promise<string> {
  const key = keyOf(path, id)
  await queue.settled(key)
  return queue.waiting(key) ?? window.api.workspace.loadNote(path, id)
}

export const takeUnwrittenNotes = queue.take
export const putBackNotes = queue.putBack
export const notesUnsaved = queue.unsaved
export const notesFailing = queue.failing
export const onNoteWritten = (fn: () => void): (() => void) => queue.subscribe(fn)

registerFlusher(queue.retry)
registerUnsaved(queue.unsaved)
