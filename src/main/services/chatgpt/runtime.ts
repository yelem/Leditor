/**
 * The live ChatGPT session manager and fetch, set once at startup by
 * instance.ts (which needs Electron) and by tests (which use fakes).
 */

import type { FetchLike } from './oauth'
import type { ChatGptSessions } from './session'

export interface ChatGptRuntime {
  sessions: ChatGptSessions
  fetch: FetchLike
  /** Bounded backoff before retrying a temporarily unavailable route. */
  sleep: (ms: number) => Promise<void>
}

let runtime: ChatGptRuntime | null = null

export function setChatGptRuntime(next: ChatGptRuntime | null): void {
  runtime = next
}

export function getChatGptRuntime(): ChatGptRuntime {
  if (!runtime) throw new Error('ChatGPT runtime is not initialized')
  return runtime
}
