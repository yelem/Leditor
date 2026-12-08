/**
 * Abstraction over the language model. All calls happen in main only.
 *
 * A single AiProvider interface with two implementations:
 *  - AnthropicProvider     — Claude via @anthropic-ai/sdk;
 *  - OpenAICompatProvider  — any OpenAI-compatible endpoint (fetch + SSE).
 *
 * improveText / checkGrammar / testConnection are implemented in the base
 * class on top of chat(), so they are identical for all providers.
 */

import Anthropic from '@anthropic-ai/sdk'
import {
  type AiChatMessage,
  type AiModelInfo,
  type AiProviderKind,
  type AiTestResult,
  type GrammarEdit
} from '@shared/ai-types'
import { tMain } from '../i18n'

export interface ChatOptions {
  signal?: AbortSignal
  onDelta?: (text: string) => void
  /**
   * The model is emitting reasoning tokens and no answer yet. Called as a
   * heartbeat only — the reasoning text is deliberately not passed on.
   */
  onThinking?: () => void
  maxTokens?: number
  /**
   * Ask the model to reason as little as it allows. Proofreading needs no
   * deliberation, and a reasoning model left at its default spends minutes and
   * thousands of tokens on a paragraph (measured: 64 s against 2.5 s).
   */
  minimalReasoning?: boolean
}

/** Progress of a multi-chunk proofreading request. */
export interface GrammarProgress {
  done: number
  total: number
}

export interface GrammarOptions extends ChatOptions {
  onProgress?: (progress: GrammarProgress) => void
}

export interface AiProvider {
  chat: (messages: AiChatMessage[], opts?: ChatOptions) => Promise<string>
  improveText: (text: string, instruction: string, opts?: ChatOptions) => Promise<string>
  checkGrammar: (text: string, opts?: GrammarOptions) => Promise<GrammarEdit[]>
  testConnection: () => Promise<AiTestResult>
  listModels: () => Promise<AiModelInfo[]>
}

/**
 * The model streamed reasoning until it hit the token limit and never got to
 * the answer. Typed so a caller can retry with a larger budget.
 */
export class EmptyReplyError extends Error {}

/** Strip noise around JSON: reasoning-model think blocks and ``` fences. */
function stripNoise(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<\|[^|]*\|>/g, '')
    .replace(/```[a-zA-Z]*\n?/g, '')
    .replace(/```/g, '')
}

/**
 * Find ALL balanced JSON arrays in the text, correctly skipping brackets
 * inside string literals. All candidates must be tried because reasoning
 * models emit brackets in their deliberations before the real array.
 */
function extractJsonArrays(text: string): string[] {
  const out: string[] = []
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '[') continue
    let depth = 0
    let inStr = false
    let esc = false
    for (let j = i; j < text.length; j++) {
      const ch = text[j]
      if (inStr) {
        if (esc) esc = false
        else if (ch === '\\') esc = true
        else if (ch === '"') inStr = false
        continue
      }
      if (ch === '"') inStr = true
      else if (ch === '[') depth++
      else if (ch === ']') {
        depth--
        if (depth === 0) {
          out.push(text.slice(i, j + 1))
          break
        }
      }
    }
  }
  return out
}

function toEdits(parsed: unknown): GrammarEdit[] {
  if (!Array.isArray(parsed)) return []
  return parsed
    .filter(
      (e): e is GrammarEdit =>
        typeof e === 'object' &&
        e !== null &&
        typeof (e as GrammarEdit).original === 'string' &&
        typeof (e as GrammarEdit).suggestion === 'string'
    )
    .map((e) => ({
      original: e.original,
      suggestion: e.suggestion,
      reason: typeof e.reason === 'string' ? e.reason : ''
    }))
}

/** Extract the JSON array of edits from the model reply (tolerant of surrounding text). */
function parseGrammar(raw: string): GrammarEdit[] {
  const tryParse = (s: string): unknown => {
    try {
      return JSON.parse(s)
    } catch {
      return undefined
    }
  }
  // Of all balanced arrays, take the one that yields the most valid edits.
  let best: GrammarEdit[] = []
  for (const candidate of extractJsonArrays(stripNoise(raw))) {
    const parsed = tryParse(candidate) ?? tryParse(candidate.replace(/,\s*([\]}])/g, '$1'))
    const edits = toEdits(parsed)
    if (edits.length > best.length) best = edits
  }
  return best
}

/**
 * Max characters of text in one proofreading request. The reply's token budget
 * has to cover the model's reasoning as well as the JSON of edits, and a
 * reasoning model spends the more of it the longer the fragment is — a whole
 * chapter in one request runs out of budget mid-reasoning and returns nothing.
 * Models also proofread a long fragment noticeably less carefully.
 */
const GRAMMAR_CHUNK_CHARS = 4000

/**
 * Reply budget for one proofreading request. A chunk of the size above needs
 * some 1500 tokens for a reasoning model, but the length of the reasoning
 * varies a lot between runs on the same text, so the budget is generous — and
 * a chunk that overruns it anyway is retried once with twice as much.
 */
const GRAMMAR_MAX_TOKENS = 8192

/** How many proofreading chunks are in flight at once. */
const GRAMMAR_CONCURRENCY = 3

/**
 * Split the text into chunks of at most `limit` characters, preferring
 * paragraph breaks, then sentence ends, and only then a hard cut. Chunks are
 * verbatim slices: the model must quote fragments character for character for
 * the edits to be matched back to the document.
 */
function splitForGrammar(text: string, limit: number): string[] {
  if (text.length <= limit) return [text]

  // Pieces small enough to be packed; anything still too long is cut harder.
  const split = (parts: string[], separator: RegExp): string[] =>
    parts.flatMap((part) =>
      part.length <= limit ? [part] : part.split(separator).filter((p) => p.length > 0)
    )
  let pieces = split([text], /(?<=\n)/)
  pieces = split(pieces, /(?<=[.!?…][»"')\]]?\s)/)
  pieces = pieces.flatMap((part) => {
    if (part.length <= limit) return [part]
    const out: string[] = []
    for (let i = 0; i < part.length; i += limit) out.push(part.slice(i, i + limit))
    return out
  })

  // Greedily pack the pieces back up to the limit.
  const chunks: string[] = []
  let current = ''
  for (const piece of pieces) {
    if (current && current.length + piece.length > limit) {
      chunks.push(current)
      current = ''
    }
    current += piece
  }
  if (current) chunks.push(current)
  return chunks.filter((c) => c.trim().length > 0)
}

/**
 * Reply budget of a Claude chat turn. Current Claude models think before they
 * answer and that thinking counts against max_tokens; the request streams, so
 * a large budget costs nothing until it is used.
 */
const ANTHROPIC_CHAT_MAX_TOKENS = 64000

/** Model list and connection test: a hung server must not freeze the dialog. */
const LIST_TIMEOUT_MS = 30_000
const TEST_TIMEOUT_MS = 120_000

/** Default Claude model when a profile names none. */
const DEFAULT_CLAUDE_MODEL = 'claude-opus-5-5'

abstract class BaseProvider implements AiProvider {
  abstract chat(messages: AiChatMessage[], opts?: ChatOptions): Promise<string>
  abstract listModels(): Promise<AiModelInfo[]>

  async improveText(text: string, instruction: string, opts?: ChatOptions): Promise<string> {
    const messages: AiChatMessage[] = [
      {
        role: 'system',
        content:
          'You are an attentive literary editor. Rewrite the provided text according to the user’s instruction, preserving the author’s meaning and the language of the text. Return ONLY the reworked text, without comments, explanations or surrounding quotes.'
      },
      { role: 'user', content: `Instruction: ${instruction}\n\nText:\n${text}` }
    ]
    const result = await this.chat(messages, { ...opts, maxTokens: opts?.maxTokens ?? 8192 })
    return result.trim()
  }

  async checkGrammar(text: string, opts?: GrammarOptions): Promise<GrammarEdit[]> {
    // A long fragment is proofread in several requests, a few at a time; the
    // edits of all of them are merged in text order. Duplicates are not
    // filtered out: a repeated typo is a separate edit, and the caller matches
    // each one to its own occurrence.
    const { onProgress, ...chatOpts } = opts ?? {}
    const budget = chatOpts.maxTokens ?? GRAMMAR_MAX_TOKENS
    const fast: ChatOptions = { ...chatOpts, minimalReasoning: true }
    const chunks = splitForGrammar(text, GRAMMAR_CHUNK_CHARS)
    const results: GrammarEdit[][] = new Array(chunks.length)
    let done = 0
    let next = 0
    let failure: unknown = null
    onProgress?.({ done, total: chunks.length })

    const checkOne = async (chunk: string): Promise<GrammarEdit[]> => {
      try {
        return await this.checkGrammarChunk(chunk, fast, budget)
      } catch (error) {
        // The reasoning ran away and ate the budget — one more try with twice
        // as much before giving up on the whole check.
        if (!(error instanceof EmptyReplyError)) throw error
        return this.checkGrammarChunk(chunk, fast, budget * 2)
      }
    }
    const worker = async (): Promise<void> => {
      while (failure === null && next < chunks.length) {
        const index = next++
        try {
          results[index] = await checkOne(chunks[index])
        } catch (error) {
          failure ??= error
          return
        }
        onProgress?.({ done: ++done, total: chunks.length })
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(GRAMMAR_CONCURRENCY, chunks.length) }, worker)
    )
    if (failure !== null) throw failure
    return results.flat()
  }

  /** One proofreading request over a fragment that fits the token budget. */
  private async checkGrammarChunk(
    text: string,
    opts: ChatOptions | undefined,
    maxTokens: number
  ): Promise<GrammarEdit[]> {
    const messages: AiChatMessage[] = [
      {
        role: 'system',
        content:
          'Do not think out loud and do not write introductions — output a JSON array right away. ' +
          'You are a proofreader. Detect the language of the text and fix only OBVIOUS errors in that language: ' +
          'spelling, punctuation, grammar, agreement, typos. ' +
          'Do NOT touch style or authorial phrasing: no rewrites for elegance, no synonyms, ' +
          'no word-order changes, no acceptable-punctuation changes. When in doubt — skip. ' +
          'Do not include correct fragments. For each real error return an object ' +
          '{"original":"<exact fragment as in the text>","suggestion":"<corrected fragment>","reason":"<brief, in the language of the text>"}. ' +
          'Copy the original field from the text character for character. ' +
          'Respond with ONLY a JSON array of such objects, no explanations, no Markdown, no ``` . ' +
          'If there are no obvious errors, return []. ' +
          'Example: [{"original":"teh word","suggestion":"the word","reason":"typo"},' +
          '{"original":"some one","suggestion":"someone","reason":"missing joining"}]'
      },
      { role: 'user', content: `Check the text and return a JSON array of edits:\n\n${text}` }
    ]
    const raw = await this.chat(messages, { ...opts, maxTokens })
    return parseGrammar(raw)
  }

  async testConnection(): Promise<AiTestResult> {
    try {
      // The budget leaves room for a reasoning model to think first: a tiny one
      // made a healthy connection fail with an empty reply.
      const reply = await this.chat([{ role: 'user', content: 'Reply with a single word: hello.' }], {
        maxTokens: 2048,
        signal: AbortSignal.timeout(TEST_TIMEOUT_MS)
      })
      return { ok: true, reply: reply.trim().slice(0, 200) }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
}

/** Claude provider on top of the official SDK. */
class AnthropicProvider extends BaseProvider {
  constructor(
    private readonly apiKey: string,
    private readonly model: string
  ) {
    super()
  }

  async chat(messages: AiChatMessage[], opts?: ChatOptions): Promise<string> {
    const client = new Anthropic({ apiKey: this.apiKey })
    const system = messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n')
    const conversation = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }))

    const run = async (lowEffort: boolean): Promise<string> => {
      const stream = client.messages.stream(
        {
          model: this.model,
          // Current models think before answering and the thinking counts
          // against this limit, so a chat reply gets a streaming-sized budget.
          max_tokens: opts?.maxTokens ?? ANTHROPIC_CHAT_MAX_TOKENS,
          system: system || undefined,
          messages: conversation,
          ...(lowEffort ? { output_config: { effort: 'low' as const } } : {})
        },
        { signal: opts?.signal }
      )

      let full = ''
      stream.on('text', (delta) => {
        full += delta
        opts?.onDelta?.(delta)
      })
      stream.on('thinking', () => opts?.onThinking?.())
      const message = await stream.finalMessage()
      // A declined request and a budget spent on thinking both end with no
      // text — say so instead of returning an empty reply.
      if (message.stop_reason === 'refusal') throw new Error(tMain('main.errRefusal'))
      if (!full && message.stop_reason === 'max_tokens') {
        throw new EmptyReplyError(tMain('main.errEmptyReply'))
      }
      return full
    }

    if (!opts?.minimalReasoning) return run(false)
    try {
      return await run(true)
    } catch (error) {
      // Older models do not take an effort level: ask again without one.
      if (error instanceof Anthropic.BadRequestError && /effort|output_config/i.test(error.message)) {
        return run(false)
      }
      throw error
    }
  }

  async listModels(): Promise<AiModelInfo[]> {
    const client = new Anthropic({ apiKey: this.apiKey })
    const out: AiModelInfo[] = []
    // Iterating the page walks every page, not just the first.
    for await (const m of client.models.list({}, { timeout: LIST_TIMEOUT_MS })) out.push({ id: m.id })
    return out
  }
}

/**
 * Request fields that ask an OpenAI-compatible server to reason less. There is
 * no common one: DeepSeek turns reasoning off with `thinking`, OpenAI, Gemini,
 * Ollama and LM Studio take `reasoning_effort`. Both are sent, and a server that
 * rejects one gets the request again without it.
 */
const REASONING_HINTS: Record<string, unknown> = {
  thinking: { type: 'disabled' },
  reasoning_effort: 'low'
}

/** Hints a given endpoint + model has rejected, so they are not sent again. */
const rejectedHints = new Map<string, Set<string>>()

/** Provider for any OpenAI-compatible API (LM Studio, Ollama, OpenAI, …). */
class OpenAICompatProvider extends BaseProvider {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly model: string
  ) {
    super()
  }

  private url(path: string): string {
    return `${this.baseUrl.replace(/\/+$/, '')}${path}`
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' }
    if (this.apiKey) h.Authorization = `Bearer ${this.apiKey}`
    return h
  }

  private post(body: Record<string, unknown>, signal?: AbortSignal): Promise<Response> {
    return fetch(this.url('/chat/completions'), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(body),
      signal
    })
  }

  async chat(messages: AiChatMessage[], opts?: ChatOptions): Promise<string> {
    const body: Record<string, unknown> = {
      model: this.model,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      stream: true
    }
    // Send max_tokens only when set explicitly (improve/grammar);
    // chat is unlimited — the server decides based on the model context.
    if (opts?.maxTokens != null) body.max_tokens = opts.maxTokens

    const hintKey = `${this.baseUrl}|${this.model}`
    if (opts?.minimalReasoning) {
      const rejected = rejectedHints.get(hintKey)
      for (const [name, value] of Object.entries(REASONING_HINTS)) {
        if (!rejected?.has(name)) body[name] = value
      }
    }

    let res = await this.post(body, opts?.signal)

    for (let retries = 0; !res.ok && retries < 3; retries++) {
      const errText = await res.text().catch(() => '')
      const fail = (): Error =>
        new Error(
          tMain('main.errServer', { status: res.status }) +
            (errText ? `: ${errText.slice(0, 300)}` : '')
        )
      if (res.status !== 400 && res.status !== 422) throw fail()

      // Newer OpenAI models (gpt-5.x, o-series) reject max_tokens and require
      // max_completion_tokens. Local servers (LM Studio, Ollama) only understand
      // max_tokens, so it is sent first and the request is retried with the new
      // parameter name on refusal.
      if (body.max_tokens != null && /max_completion_tokens/.test(errText)) {
        body.max_completion_tokens = body.max_tokens
        delete body.max_tokens
      } else {
        // A reasoning hint the server does not know (or the model does not
        // support): drop the one the error names, or all of them if it names
        // none, and remember only the named ones.
        const sent = Object.keys(REASONING_HINTS).filter((name) => name in body)
        if (sent.length === 0) throw fail()
        const named = sent.filter((name) => errText.includes(name))
        for (const name of named.length > 0 ? named : sent) delete body[name]
        if (named.length > 0) {
          const rejected = rejectedHints.get(hintKey) ?? new Set<string>()
          named.forEach((name) => rejected.add(name))
          rejectedHints.set(hintKey, rejected)
        }
      }
      res = await this.post(body, opts?.signal)
    }

    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => '')
      throw new Error(
        tMain('main.errServer', { status: res.status }) +
          (errText ? `: ${errText.slice(0, 300)}` : '')
      )
    }

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let full = ''
    let truncated = false

    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data:')) continue
        const data = trimmed.slice(5).trim()
        if (data === '[DONE]') continue
        try {
          const json = JSON.parse(data) as {
            choices?: Array<{
              delta?: { content?: string; reasoning_content?: string; reasoning?: string }
              finish_reason?: string | null
            }>
          }
          const choice = json.choices?.[0]
          if (choice?.finish_reason === 'length') truncated = true
          const delta = choice?.delta?.content
          if (delta) {
            full += delta
            opts?.onDelta?.(delta)
          } else if (choice?.delta?.reasoning_content || choice?.delta?.reasoning) {
            // Field name differs by server: reasoning_content (DeepSeek,
            // LM Studio) or reasoning (OpenRouter and others).
            opts?.onThinking?.()
          }
        } catch {
          /* skip non-JSON lines (SSE comments) */
        }
      }
    }
    // A reasoning model can burn the whole token budget on its reasoning and
    // stream nothing into content. Silence looks like a hang, so report it.
    if (!full && truncated) throw new EmptyReplyError(tMain('main.errEmptyReply'))
    return full
  }

  async listModels(): Promise<AiModelInfo[]> {
    const res = await fetch(this.url('/models'), {
      headers: this.headers(),
      signal: AbortSignal.timeout(LIST_TIMEOUT_MS)
    })
    if (!res.ok) throw new Error(tMain('main.errServerModels', { status: res.status }))
    const json = (await res.json()) as { data?: Array<{ id?: string }> }
    return (json.data ?? [])
      .filter((m): m is { id: string } => typeof m.id === 'string')
      .map((m) => ({ id: m.id }))
  }
}

/** Create a provider from its kind and parameters. */
export function createProvider(
  kind: AiProviderKind,
  params: { apiKey: string; baseUrl: string; model: string }
): AiProvider {
  if (kind === 'anthropic') {
    return new AnthropicProvider(params.apiKey, params.model || DEFAULT_CLAUDE_MODEL)
  }
  return new OpenAICompatProvider(params.baseUrl, params.apiKey, params.model)
}
