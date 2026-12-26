import { useCallback, useMemo } from 'react'
import { type CardKind, type StoryCard, CARD_KINDS, cardInWork, workOf } from '@shared/card-types'
import type { FieldName } from '@shared/story-extract'
import { type Cards, useCards, useProject, useUi } from '@renderer/store'
import { findNodeTitle } from '@renderer/lib/tree'
import { useT } from '@renderer/lib/i18n'
import { openCardsDialog } from './cards-ui'
import { fieldLabel } from './card-labels'

export interface Work {
  /** Top-level folder of what is open; '' — outside folders. */
  id: string
  name: string | null
  cards: StoryCard[]
  all: Cards
}

/** The book of the open chapter or canvas, with its cards. */
export function useWork(): Work {
  const { manifest, activeDocId, canvasId } = useProject()
  const all = useCards()
  return useMemo(() => {
    const tree = manifest?.tree ?? []
    const id = workOf(tree, canvasId ?? activeDocId)
    return {
      id,
      name: id ? findNodeTitle(tree, id) : null,
      cards: all.cards.filter((c) => cardInWork(c, id, tree, manifest?.trash ?? [])),
      all
    }
  }, [manifest, activeDocId, canvasId, all])
}

/** Names of the fields of every kind, for the assistant. */
export function useFieldNames(): Record<CardKind, FieldName[]> {
  const t = useT()
  const { kinds } = useCards()
  return useMemo(
    () =>
      Object.fromEntries(
        CARD_KINDS.map((k) => [k, kinds[k].fields.map((f) => ({ id: f.id, label: fieldLabel(t, f) }))])
      ) as Record<CardKind, FieldName[]>,
    [kinds, t]
  )
}

/** Open a chapter at the words quoted, from any of the card dialogs. */
export function useOpenQuote(): (docId: string, quote: string) => void {
  const { canvasId, selectDocument, openFromCanvas } = useProject()
  const { setPendingFind } = useUi()
  return useCallback(
    (docId, quote) => {
      openCardsDialog(null)
      setPendingFind({ docId, query: quote, caseSensitive: true, index: 0 })
      if (canvasId) openFromCanvas(docId)
      else selectDocument(docId)
    },
    [canvasId, selectDocument, openFromCanvas, setPendingFind]
  )
}
