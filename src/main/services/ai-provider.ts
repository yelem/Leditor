/**
 * Abstraction over the language model. All calls happen in main only.
 *
 * A single AiProvider interface (ai-base.ts) with three implementations:
 *  - AnthropicProvider     — Claude via @anthropic-ai/sdk;
 *  - OpenAICompatProvider  — any OpenAI-compatible endpoint (fetch + SSE);
 *  - ChatGptPlanProvider   — the user's ChatGPT plan (chatgpt/provider.ts).
 *
 * improveText / checkGrammar / testConnection are implemented in the base
 * class on top of chat(), so they are identical for all providers.
 */

import Anthropic from '@anthropic-ai/sdk'
import { type AiChatMessage, type AiEffort, type AiModelInfo, type AiProviderKind } from '@shared/ai-types'
import { tMain } from '../i18n'
import {
  type AiProvider,
  type ChatOptions,
  type ReasoningLevel,
  BaseProvider,
  EmptyReplyError,
  LIST_TIMEOUT_MS
} from './ai-base'
import { ChatGptPlanProvider } from './chatgpt/provider'

export type { AiProvider, ChatOptions, GrammarOptions, GrammarProgress } from './ai-base'
export { EmptyReplyError } from './ai-base'

/**
 * Reply budget of a Claude chat turn. Current Claude models think before they
 * answer and that thinking counts against max_tokens; the request streams, so
 * a large budget costs nothing until it is used.
 */
const ANTHROPIC_CHAT_MAX_TOKENS = 64000

/** Default Claude model when a profile names none. */
const DEFAULT_CLAUDE_MODEL = 'claude-opus-5-5'

/**
 * Effort levels to try for Claude, best first: a model that rejects one (older
 * models have no xhigh, some none at all) gets the next, and finally none.
 */
const CLAUDE_EFFORT_LADDER: Record<ReasoningLevel, Array<ReasoningLevel | null>> = {
  low: ['low', null],
  medium: ['medium', null],
  high: ['high', null],
  xhigh: ['xhigh', 'high', null]
}

/**
 * The key goes to Anthropic only: without these the SDK would take the address
 * and a token from ANTHROPIC_* variables of the system, when some are set.
 */
const anthropicClient = (apiKey: string): Anthropic =>
  new Anthropic({ apiKey, authToken: null, baseURL: 'https://api.anthropic.com' })

/** Claude provider on top of the official SDK. */
class AnthropicProvider extends BaseProvider {
  constructor(
    private readonly apiKey: string,
    private readonly model: string
  ) {
    super()
  }

  async chat(messages: AiChatMessage[], opts?: ChatOptions): Promise<string> {
    const client = anthropicClient(this.apiKey)
    const system = messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n')
    const conversation = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }))

    const run = async (effort: ReasoningLevel | null): Promise<string> => {
      const stream = client.messages.stream(
        {
          model: this.model,
          // Current models think before answering and the thinking counts
          // against this limit, so a chat reply gets a streaming-sized budget.
          max_tokens: opts?.maxTokens ?? ANTHROPIC_CHAT_MAX_TOKENS,
          system: system || undefined,
          messages: conversation,
          ...(effort ? { output_config: { effort } } : {})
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

    const ladder = opts?.reasoning ? CLAUDE_EFFORT_LADDER[opts.reasoning] : [null]
    for (let i = 0; ; i++) {
      try {
        return await run(ladder[i])
      } catch (error) {
        // A model that does not take this effort level: ask again one step
        // down (nothing was streamed — the request was refused up front).
        const rejected =
          error instanceof Anthropic.BadRequestError && /effort|output_config/i.test(error.message)
        if (!rejected || i + 1 >= ladder.length) throw error
      }
    }
  }

  async listModels(): Promise<AiModelInfo[]> {
    const client = anthropicClient(this.apiKey)
    const out: AiModelInfo[] = []
    // Iterating the page walks every page, not just the first.
    for await (const m of client.models.list({}, { timeout: LIST_TIMEOUT_MS })) out.push({ id: m.id })
    return out
  }
}

/**
 * Request fields that set how much an OpenAI-compatible server reasons. There
 * is no common one: DeepSeek turns reasoning off with `thinking`, OpenAI,
 * Gemini, Ollama and LM Studio take `reasoning_effort`. 'high' sends nothing —
 * the server's normal depth, which keeps local models that know neither field
 * working exactly as before. A server that rejects a field gets the request
 * again without it.
 */
function reasoningHints(level: ReasoningLevel | undefined): Record<string, unknown> {
  switch (level) {
    case 'low':
      return { thinking: { type: 'disabled' }, reasoning_effort: 'low' }
    case 'medium':
      return { reasoning_effort: 'medium' }
    case 'xhigh':
      return { reasoning_effort: 'high' }
    default:
      return {}
  }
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
    const hints = reasoningHints(opts?.reasoning)
    const rejected = rejectedHints.get(hintKey)
    for (const [name, value] of Object.entries(hints)) {
      if (!rejected?.has(name)) body[name] = value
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
        const sent = Object.keys(hints).filter((name) => name in body)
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
  params: {
    apiKey: string
    baseUrl: string
    model: string
    effort?: AiEffort
    /** ChatGPT plan: the profile whose stored OAuth session is used. */
    profileId?: string
  }
): AiProvider {
  let provider: BaseProvider
  if (kind === 'anthropic') {
    provider = new AnthropicProvider(params.apiKey, params.model || DEFAULT_CLAUDE_MODEL)
  } else if (kind === 'chatgpt-plan') {
    // No key and no address: the OAuth session lives in main, keyed by the
    // profile, and requests go only to the fixed OpenAI endpoints.
    if (!params.profileId) throw new Error(tMain('main.errChatgptNotSignedIn'))
    provider = new ChatGptPlanProvider(params.profileId, params.model)
  } else {
    provider = new OpenAICompatProvider(params.baseUrl, params.apiKey, params.model)
  }
  provider.effort = params.effort ?? 'balanced'
  return provider
}
