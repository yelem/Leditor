import { useSyncExternalStore } from 'react'
import type { GrammarEdit } from '@shared/ai-types'

/**
 * What the assistant asks of an open chapter: to show its edits in the text, or
 * to proofread the whole of it. Taken by the pane that has the chapter, once it
 * is loaded.
 */
export interface EditorTask {
  docId: string
  /** Null: proofread the chapter. */
  edits: GrammarEdit[] | null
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
