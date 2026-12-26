import { useEffect, useSyncExternalStore } from 'react'
import type { AiChatMessage, AiStreamEvent } from '@shared/ai-types'

/**
 * Conversations with the assistant, one per work of a project.
 *
 * They live outside the chat panel: a reply goes on being written into its own
 * conversation while the user is in another work, or has the notes open in the
 * panel's place.
 */
export interface Chat {
  messages: AiChatMessage[]
  /** Text typed and not sent yet. */
  draft: string
  /** Loaded: until then nothing may be sent (it would overwrite the file). */
  ready: boolean
  streaming: boolean
  /**
   * When a reasoning model started deliberating (null — it is not, or the
   * answer has already begun). Only a sign of life: the reasoning text itself
   * is never streamed or stored.
   */
  thinkingSince: number | null
}

interface Run {
  requestId: string
  key: string
  path: string
  workId: string
  /** Handed over to main; before that the context is being read. */
  sent: boolean
  formatError: (error: unknown) => string
}

const EMPTY: Chat = { messages: [], draft: '', ready: false, streaming: false, thinkingSince: null }

const chats = new Map<string, Chat>()
const runs = new Map<string, Run>()
const listeners = new Set<() => void>()
// Streaming buffers by request: accumulated deltas are applied to the state
// once per frame (requestAnimationFrame), not per token — with a fast stream
// this keeps re-rendering of the growing reply within the frame budget.
const buffers = new Map<string, string>()
let frame: number | null = null
// Writes go one after another, and a load waits for them.
let lastWrite: Promise<void> = Promise.resolve()

const keyOf = (path: string, workId: string): string => `${path}\n${workId}`
const chatOf = (key: string): Chat => chats.get(key) ?? EMPTY
const runOf = (key: string): Run | undefined => [...runs.values()].find((r) => r.key === key)

function update(key: string, patch: Partial<Chat>): void {
  chats.set(key, { ...chatOf(key), ...patch })
  listeners.forEach((fn) => fn())
}

function save(path: string, workId: string, messages: AiChatMessage[]): void {
  lastWrite = lastWrite
    .then(() => window.api.workspace.saveChat(path, workId, messages))
    .catch(() => undefined)
}

function withReply(messages: AiChatMessage[], change: (prev: string) => string): AiChatMessage[] {
  const last = messages[messages.length - 1]
  if (last?.role !== 'assistant') return messages
  return [...messages.slice(0, -1), { ...last, content: change(last.content) }]
}

/** Move what has arrived for a request into its conversation. */
function applyBuffer(run: Run): void {
  const chunk = buffers.get(run.requestId)
  if (!chunk) return
  buffers.delete(run.requestId)
  update(run.key, { messages: withReply(chatOf(run.key).messages, (prev) => prev + chunk) })
}

function applyBuffers(): void {
  frame = null
  runs.forEach(applyBuffer)
}

/**
 * End a request: flush its buffer, release the conversation and save it.
 * `error` replaces the reply when the request failed. Every exit path goes
 * through here — a request that ends without it would leave the conversation
 * stuck in the streaming state.
 */
function finish(run: Run, error: unknown = null): void {
  applyBuffer(run)
  runs.delete(run.requestId)
  buffers.delete(run.requestId)
  let { messages } = chatOf(run.key)
  if (error !== null) messages = withReply(messages, () => run.formatError(error))
  update(run.key, { messages, streaming: false, thinkingSince: null })
  save(run.path, run.workId, messages)
}

function onStream(e: AiStreamEvent): void {
  const run = runs.get(e.requestId)
  if (!run) return
  if (e.type === 'delta') {
    buffers.set(run.requestId, (buffers.get(run.requestId) ?? '') + e.text)
    if (frame === null) frame = requestAnimationFrame(applyBuffers)
    // The answer has started — the deliberation is over.
    if (chatOf(run.key).thinkingSince !== null) update(run.key, { thinkingSince: null })
  } else if (e.type === 'thinking') {
    // Arrives per reasoning token; the timestamp is set once, so the counter
    // measures the whole deliberation and the state is not churned.
    if (chatOf(run.key).thinkingSince === null) update(run.key, { thinkingSince: Date.now() })
  } else {
    finish(run, e.type === 'error' ? e.error : null)
  }
}

let subscribed = false

/** Load a conversation, unless a reply is being written into it. */
async function load(path: string, workId: string): Promise<void> {
  if (!subscribed) {
    subscribed = true
    window.api.ai.onStream(onStream)
  }
  const key = keyOf(path, workId)
  if (runOf(key)) return
  update(key, { ready: false })
  await lastWrite
  const messages = await window.api.workspace.loadChat(path, workId)
  if (!chatOf(key).ready) update(key, { messages, ready: true })
}

/** Drop the requests of other projects: their conversations are closed. */
function dropOtherProjects(path: string | null): void {
  for (const run of [...runs.values()]) {
    if (run.path === path) continue
    runs.delete(run.requestId)
    buffers.delete(run.requestId)
    void window.api.ai.abort(run.requestId)
  }
  for (const key of [...chats.keys()]) {
    if (path === null || !key.startsWith(`${path}\n`)) chats.delete(key)
  }
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** The conversation of one work, loaded when it is shown. */
export function useChat(path: string | null, workId: string): Chat {
  useEffect(() => dropOtherProjects(path), [path])
  useEffect(() => {
    if (path) void load(path, workId).catch(() => undefined)
  }, [path, workId])
  return useSyncExternalStore(subscribe, () => (path ? chatOf(keyOf(path, workId)) : EMPTY))
}

export function setDraft(path: string, workId: string, draft: string): void {
  update(keyOf(path, workId), { draft })
}

/**
 * Send a message. `request` makes what goes to the model out of the history
 * (it may read files, so it runs after the message is shown).
 */
export async function sendMessage(
  path: string,
  workId: string,
  text: string,
  request: (history: AiChatMessage[]) => Promise<AiChatMessage[]>,
  formatError: (error: unknown) => string
): Promise<void> {
  const key = keyOf(path, workId)
  const chat = chatOf(key)
  if (!chat.ready || chat.streaming) return
  const history: AiChatMessage[] = [...chat.messages, { role: 'user', content: text }]
  const run: Run = { requestId: crypto.randomUUID(), key, path, workId, sent: false, formatError }
  runs.set(run.requestId, run)
  update(key, { messages: [...history, { role: 'assistant', content: '' }], streaming: true })
  save(path, workId, history)
  try {
    const messages = await request(history)
    // Stopped, or the project was closed, while the context was being read.
    if (!runs.has(run.requestId)) return
    run.sent = true
    await window.api.ai.chat(run.requestId, messages)
  } catch (err) {
    // Normally the failure already arrived as an 'error' event, which ended the
    // request. If it did not (the request never reached the model — no profile,
    // no key, a failure while building the context), end it here.
    if (runs.has(run.requestId)) finish(run, err)
  }
}

/** Stop the reply being written into a conversation; what has arrived stays. */
export function stopReply(path: string, workId: string): void {
  const run = runOf(keyOf(path, workId))
  if (!run) return
  if (!run.sent) {
    finish(run)
    return
  }
  void window.api.ai.abort(run.requestId)
  // The abort is answered by a 'done' event; if the request is already gone in
  // main (nothing to abort), release the conversation here.
  window.setTimeout(() => {
    if (runs.has(run.requestId)) finish(run)
  }, 1000)
}

export function clearChat(path: string, workId: string): void {
  const key = keyOf(path, workId)
  const run = runOf(key)
  if (run) {
    runs.delete(run.requestId)
    buffers.delete(run.requestId)
    void window.api.ai.abort(run.requestId)
  }
  update(key, { messages: [], streaming: false, thinkingSince: null })
  save(path, workId, [])
}
