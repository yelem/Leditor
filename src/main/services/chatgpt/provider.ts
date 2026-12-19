/**
 * AI provider on the user's ChatGPT plan: Responses API with the OAuth access
 * token of a Sign in with ChatGPT session.
 *
 * The request carries only what this route accepts: model, instructions,
 * input, store: false, stream: true and, when asked for, reasoning effort.
 * No max_output_tokens, temperature, top_p or other unsupported fields — the
 * local maxTokens option of proofreading and tests is simply not sent.
 *
 * A failure never switches to another provider or billing path. A reply is
 * successful only on response.completed; incomplete, failed and broken
 * streams throw, so a partial reply is never applied to the manuscript.
 */

import type { AiChatMessage, AiModelInfo } from '@shared/ai-types'
import { tMain } from '../../i18n'
import { type ChatOptions, type ReasoningLevel, BaseProvider, EmptyReplyError, LIST_TIMEOUT_MS } from '../ai-base'
import { MODELS_URL, RESPONSES_URL } from './constants'
import { ChatGptApiError, apiError, describeAuthError, isTransient, parseApiError } from './errors'
import { ChatGptAuthError } from './oauth'
import { getChatGptRuntime } from './runtime'
import { readSse } from './sse'

/**
 * Responses `reasoning.effort` per level. 'high' is the route's normal depth
 * and sends nothing, so a model without reasoning controls still works.
 */
const EFFORT: Record<ReasoningLevel, string | null> = {
  low: 'low',
  medium: 'medium',
  high: null,
  xhigh: 'high'
}

/** Models that refused the reasoning field (unsupported_capability). */
const noReasoning = new Set<string>()

/** Pauses before retrying a temporarily unavailable route, then give up. */
const RETRY_DELAYS_MS = [1000, 3000]
const MAX_RETRY_AFTER_MS = 10_000

/**
 * The error for an aborted request: the caller's own cancel stays an abort
 * (the chat treats it as "stopped"), a sign-out becomes a readable message.
 */
function abortError(signal: AbortSignal, fallback?: unknown): unknown {
  const reason = signal.reason ?? fallback
  return reason instanceof ChatGptAuthError ? new Error(describeAuthError(reason)) : reason
}

/** The reply stopped before completion (response.incomplete). */
class IncompleteReplyError extends Error {}

type InputItem = { role: 'user' | 'assistant' | 'developer'; content: string }

/**
 * Split the conversation into instructions (the system prompts) and the
 * ordered input. System items are rejected by this route; author text stays
 * in user items, separate from the instructions.
 */
export function buildResponsesBody(
  model: string,
  messages: AiChatMessage[],
  effort: string | null
): Record<string, unknown> {
  const instructions = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n')
  const input: InputItem[] = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }))
  const body: Record<string, unknown> = { model, input, store: false, stream: true }
  if (instructions) body.instructions = instructions
  if (effort) body.reasoning = { effort }
  return body
}

function retryAfterMs(res: Response): number | null {
  const header = res.headers.get('retry-after')
  if (!header) return null
  const seconds = Number(header)
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
  const date = Date.parse(header)
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null
}

/** Stream event payloads used here (fields read defensively). */
interface StreamPayload {
  type?: string
  delta?: unknown
  item?: { type?: string }
  error?: { code?: string; message?: string; param?: string }
  code?: string
  message?: string
  param?: string
  response?: {
    status?: string
    error?: { code?: string; message?: string; param?: string } | null
    incomplete_details?: { reason?: string } | null
  }
}

export class ChatGptPlanProvider extends BaseProvider {
  constructor(
    private readonly profileId: string,
    private readonly model: string
  ) {
    super()
  }

  private async token(force = false): Promise<string> {
    try {
      return await getChatGptRuntime().sessions.accessToken(this.profileId, force)
    } catch (error) {
      throw new Error(describeAuthError(error))
    }
  }

  /** Requests stop when the caller cancels or the profile signs out. */
  private signal(own?: AbortSignal): AbortSignal {
    const session = getChatGptRuntime().sessions.signalFor(this.profileId)
    return own ? AbortSignal.any([own, session]) : session
  }

  private planCheck(): Promise<void> {
    return getChatGptRuntime()
      .sessions.status(this.profileId)
      .then((s) => {
        if (!s.signedIn) throw new Error(tMain(s.needsSignIn ? 'main.errChatgptSignInAgain' : 'main.errChatgptNotSignedIn'))
        if (!s.planEnabled) throw new Error(tMain('main.errChatgptPlanDisabled'))
      })
  }

  /**
   * Send a request, handling everything that can happen before a stream
   * opens: one forced token renewal on 401, dropping a refused reasoning
   * field, and bounded retries of a temporarily unavailable route. Nothing
   * has been shown to the user at this point, so retrying is safe.
   */
  private async open(
    build: () => { url: string; init: RequestInit },
    signal: AbortSignal,
    onRejectedField?: (err: ChatGptApiError) => boolean
  ): Promise<Response> {
    const { fetch, sleep } = getChatGptRuntime()
    let renewed = false
    let retries = 0
    let token = await this.token()
    for (;;) {
      const { url, init } = build()
      let res: Response
      try {
        res = await fetch(url, {
          ...init,
          headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` },
          signal,
          // The bearer token must never follow a redirect anywhere.
          redirect: 'error'
        })
      } catch (error) {
        if (signal.aborted) throw abortError(signal, error)
        throw new Error(tMain('main.errChatgptNetwork'))
      }
      if (res.ok) return res
      const err = apiError(res.status, parseApiError(await res.text().catch(() => '')))
      if (res.status === 401 && !renewed && err.code !== 'chatpass_v2_scope_not_authorized') {
        // The token may have been revoked early or expired between check and
        // use: renew once. A refresh that cannot work ends the session there.
        renewed = true
        token = await this.token(true)
        continue
      }
      if (onRejectedField?.(err)) continue
      if (isTransient(err) && retries < RETRY_DELAYS_MS.length) {
        const wait = Math.min(retryAfterMs(res) ?? RETRY_DELAYS_MS[retries], MAX_RETRY_AFTER_MS)
        retries++
        await sleep(wait)
        if (signal.aborted) throw abortError(signal)
        continue
      }
      throw err
    }
  }

  async chat(messages: AiChatMessage[], opts?: ChatOptions): Promise<string> {
    if (!this.model) throw new Error(tMain('main.errChatgptNoModel'))
    await this.planCheck()
    const signal = this.signal(opts?.signal)
    let effort =
      opts?.reasoning && !noReasoning.has(this.model) ? EFFORT[opts.reasoning] : null

    const res = await this.open(
      () => ({
        url: RESPONSES_URL,
        init: {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream'
          },
          body: JSON.stringify(buildResponsesBody(this.model, messages, effort))
        }
      }),
      signal,
      (err) => {
        // A model without reasoning controls: send again without the field.
        if (
          effort &&
          err.code === 'subscription_sharing_unsupported_capability' &&
          /reasoning/i.test(err.param ?? '')
        ) {
          noReasoning.add(this.model)
          effort = null
          return true
        }
        return false
      }
    )
    if (!res.body) throw new Error(tMain('main.errChatgptInterrupted'))

    let full = ''
    let refusal = ''
    let finished: 'completed' | null = null
    try {
      for await (const ev of readSse(res.body, signal)) {
        if (ev.data === '[DONE]') continue
        let payload: StreamPayload
        try {
          payload = JSON.parse(ev.data) as StreamPayload
        } catch {
          continue
        }
        const type = payload.type ?? ev.event
        if (type === 'response.output_text.delta') {
          if (typeof payload.delta === 'string' && payload.delta) {
            full += payload.delta
            opts?.onDelta?.(payload.delta)
          }
        } else if (type === 'response.refusal.delta') {
          if (typeof payload.delta === 'string') refusal += payload.delta
        } else if (
          type.startsWith('response.reasoning') ||
          (type === 'response.output_item.added' && payload.item?.type === 'reasoning')
        ) {
          // A sign of life only; reasoning text is never passed on.
          opts?.onThinking?.()
        } else if (type === 'response.completed') {
          finished = 'completed'
          break
        } else if (type === 'response.incomplete') {
          const reason = payload.response?.incomplete_details?.reason ?? 'incomplete'
          if (!full && reason === 'max_output_tokens') {
            throw new EmptyReplyError(tMain('main.errEmptyReply'))
          }
          throw new IncompleteReplyError(tMain('main.errChatgptIncomplete', { reason }))
        } else if (type === 'response.failed') {
          const e = payload.response?.error
          throw apiError(0, { code: e?.code ?? null, param: e?.param ?? null, message: e?.message ?? '' })
        } else if (type === 'error') {
          const e = payload.error ?? payload
          throw apiError(0, { code: e.code ?? null, param: e.param ?? null, message: e.message ?? '' })
        }
      }
    } catch (error) {
      if (signal.aborted) throw abortError(signal, error)
      if (
        error instanceof ChatGptApiError ||
        error instanceof EmptyReplyError ||
        error instanceof IncompleteReplyError
      ) {
        throw error
      }
      if (error instanceof ChatGptAuthError) throw new Error(describeAuthError(error))
      // A dropped connection or a malformed stream.
      throw new Error(tMain('main.errChatgptInterrupted'))
    }
    if (finished !== 'completed') {
      if (signal.aborted) throw abortError(signal)
      throw new Error(tMain('main.errChatgptInterrupted'))
    }
    if (!full && refusal) throw new Error(tMain('main.errRefusal'))
    return full
  }

  async listModels(): Promise<AiModelInfo[]> {
    await this.planCheck()
    const signal = this.signal(AbortSignal.timeout(LIST_TIMEOUT_MS))
    const res = await this.open(
      () => ({ url: MODELS_URL, init: { method: 'GET', headers: { Accept: 'application/json' } } }),
      signal
    )
    const json = (await res.json()) as {
      models?: Array<{ slug?: unknown; display_name?: unknown; visibility?: unknown }>
    }
    // Server order is kept; only models meant for display are offered.
    return (json.models ?? [])
      .filter((m) => m.visibility === 'list' && typeof m.slug === 'string' && m.slug)
      .map((m) => ({
        id: m.slug as string,
        label: typeof m.display_name === 'string' && m.display_name ? m.display_name : undefined
      }))
  }
}
