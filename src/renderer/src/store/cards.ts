import { useEffect, useSyncExternalStore } from 'react'
import { type ProjectCards, type StoryCard, defaultCards, rehomeCards } from '@shared/card-types'
import type { TreeNode } from '@shared/project-types'
import { flushAll, registerFlusher, registerUnsaved } from '@renderer/lib/flush-registry'

/**
 * Story cards of the open project. One copy for the whole window: a card
 * changed in its dialog changes on the canvas and in the panel at once.
 */
interface CardsState {
  path: string | null
  /** Null until loaded, and when the file could not be read. */
  data: ProjectCards | null
  /** The file could not be read: nothing may be written over it. */
  error: unknown
}

const EMPTY: ProjectCards = defaultCards()

let state: CardsState = { path: null, data: null, error: null }
let version = -1
let loadSeq = 0
let dirty = false
let timer: number | null = null
// Writes go one after another, and a load waits for them.
let lastWrite: Promise<void> = Promise.resolve()
const listeners = new Set<() => void>()

function set(next: CardsState): void {
  state = next
  listeners.forEach((fn) => fn())
}

function flush(): Promise<void> {
  if (timer !== null) window.clearTimeout(timer)
  timer = null
  const { path, data } = state
  if (!dirty || !path || !data) return lastWrite
  dirty = false
  const run = lastWrite.then(() => window.api.canvas.saveCards(path, data))
  lastWrite = run.catch(() => {
    // Kept as unsaved, and tried again (unless the project was changed).
    if (state.path !== path) return
    dirty = true
    if (timer === null) timer = window.setTimeout(() => void flush(), 5000)
  })
  return lastWrite
}

registerFlusher(flush)
registerUnsaved(() => dirty)

async function load(path: string): Promise<void> {
  const seq = ++loadSeq
  await lastWrite
  try {
    const data = await window.api.canvas.loadCards(path)
    if (seq === loadSeq) set({ path, data, error: null })
  } catch (error) {
    if (seq === loadSeq) set({ path, data: null, error })
  }
}

/** Read the file again, dropping what is in memory. */
export function reloadCards(path: string): void {
  if (state.path !== path) return
  dirty = false
  if (timer !== null) window.clearTimeout(timer)
  timer = null
  void load(path)
}

/** Make the store hold the cards of a project; `restored` — see restoreCount. */
export function useCardsOf(path: string | null, restored: number): void {
  useEffect(() => {
    if (state.path === path && version === restored) return
    // What was edited in the project being left is written first.
    if (state.path !== path) void flush()
    dirty = false
    version = restored
    loadSeq++
    set({ path, data: null, error: null })
    if (path) void load(path)
  }, [path, restored])
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export interface Cards extends ProjectCards {
  ready: boolean
  error: unknown
}

let shown: { of: CardsState; value: Cards } | null = null

function snapshot(): Cards {
  if (shown?.of !== state) {
    shown = {
      of: state,
      value: { ...(state.data ?? EMPTY), ready: state.data !== null, error: state.error }
    }
  }
  return shown.value
}

export const useCards = (): Cards => useSyncExternalStore(subscribe, snapshot)

export function updateCards(change: (data: ProjectCards) => ProjectCards): void {
  if (!state.data) return
  const data = change(state.data)
  if (data === state.data) return
  dirty = true
  set({ ...state, data })
  if (timer !== null) window.clearTimeout(timer)
  timer = window.setTimeout(() => void flush(), 500)
}

/**
 * Keep cards with their book: after a move in the tree (`before` is the tree
 * as it was), or once for a project whose books were moved by an older version.
 */
export async function settleCards(path: string, tree: TreeNode[], before?: TreeNode[]): Promise<void> {
  if (state.path !== path || !state.data) return
  // The canvases are read from disk.
  await flushAll()
  const places = await window.api.canvas.cardPlaces(path)
  if (state.path !== path) return
  updateCards((d) => {
    const cards = rehomeCards(d.cards, tree, places, before)
    if (before) return cards === d.cards ? d : { ...d, cards }
    return { ...d, cards, homesChecked: true }
  })
}

/** Add a card, or replace the one with its id. */
export function putCard(card: StoryCard): void {
  updateCards((d) => ({
    ...d,
    cards: d.cards.some((c) => c.id === card.id)
      ? d.cards.map((c) => (c.id === card.id ? card : c))
      : [...d.cards, card]
  }))
}

export function removeCard(id: string): void {
  updateCards((d) => ({ ...d, cards: d.cards.filter((c) => c.id !== id) }))
}
