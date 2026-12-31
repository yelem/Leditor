/**
 * Texts on their way to the disk.
 *
 * Holds the newest value of every file until it is written. Writes of one file
 * go one after another. A failed write stays here and is tried again by itself,
 * whatever is open on the screen by then: whoever made the edit may be gone.
 */

const RETRY_MS = 5000

export interface WriteQueue<T> {
  /** Write a value; rejects when it failed (it is retried all the same). */
  save: (key: string, value: T) => Promise<void>
  /** What is not on the disk yet, if anything. */
  waiting: (key: string) => T | undefined
  /** The writes of this file under way have ended, well or not. */
  settled: (key: string) => Promise<void>
  /** Try everything that failed once more, now. */
  retry: () => Promise<void>
  /** Something is not on the disk. */
  unsaved: () => boolean
  /** A write failed and has not succeeded since. */
  failing: () => boolean
  /** Forget what is waiting, so that nothing is written; returns it. */
  take: () => Map<string, T>
  /** Undo `take`: write it after all, unless there is something newer. */
  putBack: (values: Map<string, T>) => void
  /** Called with a key whenever its file was written or a write failed, and why. */
  subscribe: (fn: (key: string, ok: boolean, error?: unknown) => void) => () => void
}

export function createWriteQueue<T>(write: (key: string, value: T) => Promise<void>): WriteQueue<T> {
  const values = new Map<string, T>()
  const writes = new Map<string, Promise<void>>()
  const failed = new Set<string>()
  const listeners = new Set<(key: string, ok: boolean, error?: unknown) => void>()
  let timer: ReturnType<typeof setTimeout> | null = null

  const run = (key: string): Promise<void> => {
    const one = async (): Promise<void> => {
      // Written already by a run before this one, with a newer value.
      if (!values.has(key)) return
      const value = values.get(key) as T
      try {
        await write(key, value)
      } catch (err) {
        // Dropped in the meantime (`take`): there is nothing to retry.
        if (values.has(key)) {
          failed.add(key)
          timer ??= setTimeout(() => void retry(), RETRY_MS)
        }
        listeners.forEach((fn) => fn(key, false, err))
        throw err
      }
      failed.delete(key)
      if (values.get(key) === value) values.delete(key)
      listeners.forEach((fn) => fn(key, true))
    }
    const before = writes.get(key)
    const current = before ? before.catch(() => undefined).then(one) : one()
    writes.set(key, current)
    const done = (): void => {
      if (writes.get(key) === current) writes.delete(key)
    }
    current.then(done, done)
    return current
  }

  async function retry(): Promise<void> {
    if (timer !== null) clearTimeout(timer)
    timer = null
    await Promise.allSettled(writes.values())
    await Promise.allSettled([...failed].map(run))
  }

  return {
    save: (key, value) => {
      values.set(key, value)
      return run(key)
    },
    waiting: (key) => values.get(key),
    settled: async (key) => {
      await writes.get(key)?.catch(() => undefined)
    },
    retry,
    unsaved: () => values.size > 0,
    failing: () => failed.size > 0,
    take: () => {
      const taken = new Map(values)
      values.clear()
      failed.clear()
      return taken
    },
    putBack: (taken) => {
      for (const [key, value] of taken) {
        if (values.has(key)) continue
        values.set(key, value)
        run(key).catch(() => undefined)
      }
    },
    subscribe: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    }
  }
}
