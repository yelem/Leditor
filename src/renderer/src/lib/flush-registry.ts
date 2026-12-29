/**
 * Registry of flushers: functions that immediately write pending (debounced)
 * changes to disk: chapter text, notes, etc.
 *
 * Components with autosave register their flush; flushAll() runs before the
 * window closes (on main's request) and before a backup restore, so unsaved
 * edits are neither lost nor written over the restored state.
 *
 * A write can fail. Whatever holds text that is not on the disk says so through
 * registerUnsaved, and flushAll() answers whether everything has been written.
 */

type Flusher = () => Promise<void> | void

const flushers = new Set<Flusher>()
const unsaved = new Set<() => boolean>()

/** Register a flusher. Returns an unregister function. */
export function registerFlusher(fn: Flusher): () => void {
  flushers.add(fn)
  return () => {
    flushers.delete(fn)
  }
}

/** Register a check for text that is not on the disk. */
export function registerUnsaved(fn: () => boolean): void {
  unsaved.add(fn)
}

/** Run all registered flushers; true when everything is on the disk. */
export async function flushAll(): Promise<boolean> {
  await Promise.allSettled([...flushers].map((fn) => Promise.resolve().then(fn)))
  return ![...unsaved].some((fn) => fn())
}
