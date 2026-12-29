import { useEffect, useSyncExternalStore } from 'react'
import { type CanvasItem, dropLooseLinks } from '@shared/canvas-types'
import { registerFlusher, registerUnsaved } from '@renderer/lib/flush-registry'

/**
 * Open canvases with their undo history. They live outside the view: going to
 * a chapter and back keeps what can be undone.
 *
 * Items are never changed in place, so a history step is just the list as it
 * was, sharing with the current one everything that did not change.
 */
export interface CanvasSession {
  items: CanvasItem[]
  past: CanvasItem[][]
  future: CanvasItem[][]
  /** Loaded: until then nothing may be changed (it would overwrite the file). */
  ready: boolean
  /** The file could not be read. */
  error: unknown
  save: 'saved' | 'saving' | 'error'
}

const MAX_HISTORY = 300
const SAVE_DELAY = 800

const EMPTY: CanvasSession = { items: [], past: [], future: [], ready: false, error: null, save: 'saved' }

const sessions = new Map<string, CanvasSession>()
/** The list before a change in progress (a drag, a text being typed). */
const bases = new Map<string, CanvasItem[]>()
const dirty = new Set<string>()
const listeners = new Set<() => void>()
let timer: number | null = null
let lastWrite: Promise<void> = Promise.resolve()
let current: { path: string | null; version: number } = { path: null, version: -1 }

const keyOf = (path: string, id: string): string => `${path}\n${id}`

function patch(key: string, change: Partial<CanvasSession>): void {
  sessions.set(key, { ...(sessions.get(key) ?? EMPTY), ...change })
  listeners.forEach((fn) => fn())
}

function schedule(delay = SAVE_DELAY): void {
  if (timer !== null) window.clearTimeout(timer)
  timer = window.setTimeout(() => void flush(), delay)
}

function flush(): Promise<void> {
  if (timer !== null) window.clearTimeout(timer)
  timer = null
  for (const key of [...dirty]) {
    const session = sessions.get(key)
    dirty.delete(key)
    if (!session?.ready) continue
    const at = key.lastIndexOf('\n')
    const { items } = session
    lastWrite = lastWrite
      .then(() => window.api.canvas.save(key.slice(0, at), key.slice(at + 1), items))
      .then(() => {
        if (sessions.has(key) && !dirty.has(key)) patch(key, { save: 'saved' })
      })
      .catch(() => {
        if (!sessions.has(key)) return
        dirty.add(key)
        patch(key, { save: 'error' })
        schedule(5000)
      })
  }
  return lastWrite
}

registerFlusher(flush)
registerUnsaved(() => dirty.size > 0)

/** Sessions belong to one project, as it is on disk now. */
function enter(path: string | null, version: number): void {
  if (current.path === path && current.version === version) return
  // Another project: write what is left. A restored backup: that would
  // overwrite it (the restore had everything written before it began).
  if (current.path !== path) void flush()
  current = { path, version }
  sessions.clear()
  bases.clear()
  dirty.clear()
}

async function load(key: string, path: string, id: string): Promise<void> {
  if (sessions.get(key)?.ready) return
  patch(key, { error: null })
  await lastWrite
  try {
    const items = await window.api.canvas.load(path, id)
    if (sessions.has(key) && !sessions.get(key)?.ready) patch(key, { items, ready: true })
  } catch (error) {
    if (sessions.has(key)) patch(key, { error })
  }
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export interface CanvasActions {
  /** The items now (a handler may run before the next render). */
  get: () => CanvasItem[]
  /** A finished change: one step of the history. */
  apply: (items: CanvasItem[]) => void
  /** A change in progress; `commit` makes all since the first one a step. */
  live: (items: CanvasItem[]) => void
  commit: () => void
  /** Give up a change in progress. */
  cancel: () => void
  /** A correction that is no change of the user's (a measured height). */
  adjust: (change: (items: CanvasItem[]) => CanvasItem[]) => void
  undo: () => void
  redo: () => void
}

function actionsFor(key: string): CanvasActions {
  const get = (): CanvasItem[] => (sessions.get(key) ?? EMPTY).items
  const setItems = (items: CanvasItem[], more: Partial<CanvasSession> = {}): void => {
    if (!sessions.get(key)?.ready) return
    dirty.add(key)
    patch(key, { items, save: 'saving', ...more })
    schedule()
  }
  const step = (before: CanvasItem[], items: CanvasItem[]): void => {
    const { past } = sessions.get(key) ?? EMPTY
    setItems(items, { past: [...past.slice(-MAX_HISTORY + 1), before], future: [] })
  }
  const commit = (): void => {
    const base = bases.get(key)
    bases.delete(key)
    const items = dropLooseLinks(get())
    // A thing put there and taken away again is no change.
    if (base && (base.length !== items.length || base.some((i, n) => i !== items[n]))) step(base, items)
  }
  return {
    get,
    apply: (items) => {
      commit()
      const next = dropLooseLinks(items)
      if (next !== get()) step(get(), next)
    },
    live: (items) => {
      if (!bases.has(key)) bases.set(key, get())
      setItems(items)
    },
    commit,
    cancel: () => {
      const base = bases.get(key)
      bases.delete(key)
      if (base) setItems(base)
    },
    adjust: (change) => {
      const items = change(get())
      if (items !== get()) setItems(items)
    },
    undo: () => {
      commit()
      const { past, future, items } = sessions.get(key) ?? EMPTY
      const before = past[past.length - 1]
      if (before) setItems(before, { past: past.slice(0, -1), future: [items, ...future] })
    },
    redo: () => {
      commit()
      const { past, future, items } = sessions.get(key) ?? EMPTY
      if (future.length > 0) setItems(future[0], { past: [...past, items], future: future.slice(1) })
    }
  }
}

const actions = new Map<string, CanvasActions>()

/** One canvas and what can be done to it. */
export function useCanvas(
  path: string,
  id: string,
  version: number
): { session: CanvasSession; actions: CanvasActions } {
  const key = keyOf(path, id)
  useEffect(() => {
    enter(path, version)
    if (!sessions.has(key)) sessions.set(key, EMPTY)
    void load(key, path, id)
  }, [path, id, version, key])
  const session = useSyncExternalStore(subscribe, () => sessions.get(key) ?? EMPTY)
  let own = actions.get(key)
  if (!own) {
    own = actionsFor(key)
    actions.set(key, own)
  }
  return { session, actions: own }
}

/** Put items on a canvas that may not be open (from the cards panel, say). */
export async function addToCanvas(
  path: string,
  id: string,
  make: (items: CanvasItem[]) => CanvasItem[]
): Promise<void> {
  await changeCanvas(path, id, (items) => [...items, ...make(items)])
}

const fitListeners = new Set<(id: string) => void>()

/** A canvas was changed as a whole: if it is open, it is to be seen as a whole. */
export function showWhole(id: string): void {
  fitListeners.forEach((fn) => fn(id))
}

export function onShowWhole(fn: (id: string) => void): () => void {
  fitListeners.add(fn)
  return () => fitListeners.delete(fn)
}

/** Change a canvas that may not be open; one step of its history if it is. */
export async function changeCanvas(
  path: string,
  id: string,
  change: (items: CanvasItem[]) => CanvasItem[]
): Promise<void> {
  const key = keyOf(path, id)
  if (sessions.get(key)?.ready) {
    const own = actions.get(key) ?? actionsFor(key)
    own.apply(change(own.get()))
    return
  }
  // In the queue of writes: two additions in a row must not lose the first.
  const added = lastWrite.then(async () => {
    const items = await window.api.canvas.load(path, id)
    await window.api.canvas.save(path, id, change(items))
  })
  lastWrite = added.catch(() => undefined)
  await added
}
