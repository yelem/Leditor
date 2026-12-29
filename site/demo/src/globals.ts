/** What must be in place before any module of the program is evaluated. */
import { Buffer } from 'buffer'

// The export libraries look for it when they are loaded.
Object.assign(globalThis, { Buffer })

/**
 * The program remembers the last project, panes and tools in localStorage. In
 * the demo every visit starts afresh, so it gets one that lives in memory (and
 * works where the browser forbids the real one).
 */
class MemoryStorage implements Storage {
  private readonly items = new Map<string, string>()
  get length(): number {
    return this.items.size
  }
  key(index: number): string | null {
    return [...this.items.keys()][index] ?? null
  }
  getItem(key: string): string | null {
    return this.items.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.items.set(key, String(value))
  }
  removeItem(key: string): void {
    this.items.delete(key)
  }
  clear(): void {
    this.items.clear()
  }
}

Object.defineProperty(window, 'localStorage', { value: new MemoryStorage(), configurable: true })
