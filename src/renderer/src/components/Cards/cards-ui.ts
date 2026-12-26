import { useSyncExternalStore } from 'react'
import type { CardKind, StoryCard } from '@shared/card-types'

/** Windows about story cards: opened from the canvas, the text, the palette. */
export type CardsDialog =
  /** The cards, with one of them chosen (null: the first). */
  | { type: 'card'; id: string | null }
  | {
      type: 'new'
      kind: CardKind
      name?: string
      /** The work it is made in ('' — outside folders). */
      workId: string
      onCreated?: (card: StoryCard) => void
      /** Started from the list of cards: Cancel goes back to it. */
      inList?: boolean
    }
  | { type: 'kinds' }
  /** The assistant reads chapters: characters, relations or contradictions. */
  | { type: 'collect'; task?: CollectTask; canvasId: string | null }

export const COLLECT_TASKS = ['cards', 'relations', 'contradictions'] as const
export type CollectTask = (typeof COLLECT_TASKS)[number]

let dialog: CardsDialog | null = null
const listeners = new Set<() => void>()

export function openCardsDialog(next: CardsDialog | null): void {
  dialog = next
  listeners.forEach((fn) => fn())
}

export const useCardsDialog = (): CardsDialog | null =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => dialog
  )
