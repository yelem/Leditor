import { useSyncExternalStore } from 'react'
import type { GrammarEdit } from '@shared/ai-types'
import type { DocumentContent } from '@shared/project-types'

/**
 * What is asked of an open chapter from outside: to show the assistant's edits
 * in the text, to proofread the whole of it, or to take an earlier text. Taken by the pane that has the chapter, once it
 * is loaded.
 */
export interface EditorTask {
  docId: string
  /** Null: proofread the chapter. */
  edits: GrammarEdit[] | null
  /** With the edits, the extra spaces of the chapter. */
  spaces?: boolean
  /** The whole text becomes this one. */
  replaceWith?: DocumentContent
}

/** Edits shown in the text, and those whose place was not found. */
export interface PlacedEdits {
  added: number
  missed: number
}

interface Waiting extends EditorTask {
  /** Null: nothing came of it (cancelled, failed, another task took its place). */
  done: (result: PlacedEdits | null) => void
}

let waiting: Waiting | null = null
const listeners = new Set<() => void>()

function set(next: Waiting | null): void {
  waiting = next
  listeners.forEach((fn) => fn())
}

export function giveTask(task: EditorTask): Promise<PlacedEdits | null> {
  waiting?.done(null)
  return new Promise((done) => set({ ...task, done }))
}

/** The task, if it is for this chapter; it is given to one pane only. */
export function takeTask(docId: string): Waiting | null {
  const task = waiting?.docId === docId ? waiting : null
  if (task) set(null)
  return task
}

export const useWaitingTask = (): EditorTask | null =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => waiting
  )
