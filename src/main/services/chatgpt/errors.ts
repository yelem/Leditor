/**
 * Errors of the ChatGPT plan route, turned into messages the author can act
 * on. Messages never contain tokens, codes, callback URLs or manuscript text:
 * only an HTTP status, OpenAI's error code/param, and OpenAI's own short
 * diagnostic for unknown failures.
 */

import { tMain } from '../../i18n'
import { ChatGptAuthError } from './oauth'

/** An API (Responses / models) failure with what the docs say to keep. */
export class ChatGptApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
    readonly param: string | null
  ) {
    super(message)
    this.name = 'ChatGptApiError'
  }
}

/** Error body of the Responses API, or of direct admission ({detail}). */
export interface ApiErrorBody {
  code: string | null
  param: string | null
  message: string
}

export function parseApiError(text: string): ApiErrorBody {
  try {
    const json = JSON.parse(text) as {
      error?: { code?: unknown; param?: unknown; message?: unknown; type?: unknown }
      detail?: unknown
    }
    if (json.error && typeof json.error === 'object') {
      return {
        code: typeof json.error.code === 'string' ? json.error.code : null,
        param: typeof json.error.param === 'string' ? json.error.param : null,
        message: typeof json.error.message === 'string' ? json.error.message : ''
      }
    }
    if (typeof json.detail === 'string') return { code: null, param: null, message: json.detail }
  } catch {
    /* not JSON */
  }
  return { code: null, param: null, message: '' }
}

/** Short, single-line diagnostic text from OpenAI. */
function short(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 200)
}

/** Build the user-facing error for an API failure. */
export function apiError(status: number, body: ApiErrorBody): ChatGptApiError {
  const { code, param } = body
  const make = (message: string): ChatGptApiError => new ChatGptApiError(message, status, code, param)
  switch (code) {
    case 'subscription_sharing_usage_limit_exceeded':
      return make(tMain('main.errChatgptUsageLimit'))
    case 'subscription_sharing_user_not_eligible':
      return make(tMain('main.errChatgptNotEligible'))
    case 'subscription_sharing_usage_unavailable':
    case 'subscription_sharing_user_unavailable':
      return make(tMain('main.errChatgptUnavailable'))
    case 'subscription_sharing_unsupported_capability':
      return make(tMain('main.errChatgptUnsupported', { param: param ?? '—' }))
    case 'subscription_sharing_invalid_user':
    case 'chatpass_v2_scope_not_authorized':
    case 'chatpass_v2_invalid_authorization_context':
      return make(tMain('main.errChatgptAuthRejected', { status: `${status} ${code}` }))
    case 'subscription_sharing_route_not_supported':
      return make(tMain('main.errChatgptForbidden', { status, detail: code }))
  }
  if (status === 401) return make(tMain('main.errChatgptAuthRejected', { status }))
  if (status === 403) {
    return make(tMain('main.errChatgptForbidden', { status, detail: short(body.message) || '—' }))
  }
  if (status === 503) return make(tMain('main.errChatgptUnavailable'))
  if (status === 429) return make(tMain('main.errChatgptRateLimited'))
  const detail = [code, short(body.message)].filter(Boolean).join(': ')
  return make(tMain('main.errServer', { status }) + (detail ? `: ${detail}` : ''))
}

/** Should an admission failure be retried after a pause (bounded)? */
export function isTransient(err: ChatGptApiError): boolean {
  if (err.code === 'subscription_sharing_usage_unavailable') return true
  if (err.code === 'subscription_sharing_user_unavailable') return true
  if (err.code === null && (err.status === 503 || err.status === 502 || err.status === 504)) return true
  return false
}

/** Turn a sign-in/session failure into a message. */
export function describeAuthError(error: unknown): string {
  if (!(error instanceof ChatGptAuthError)) {
    return error instanceof Error ? error.message : String(error)
  }
  switch (error.code) {
    case 'denied':
      return tMain('main.errChatgptDenied')
    case 'cancelled':
      return tMain('main.errChatgptCancelled')
    case 'timeout':
      return tMain('main.errChatgptTimeout')
    case 'port_unavailable':
      return tMain('main.errChatgptPort')
    case 'state_mismatch':
    case 'client_mismatch':
    case 'no_code':
      return tMain('main.errChatgptState')
    case 'registration_incomplete':
      return tMain('main.errChatgptRegistration')
    case 'account_mismatch':
      return tMain('main.errChatgptAccountMismatch')
    case 'id_token_invalid':
      return tMain('main.errChatgptIdToken')
    case 'invalid_grant':
      return tMain('main.errChatgptInvalidGrant')
    case 'invalid_client':
      return tMain('main.errChatgptInvalidClient')
    case 'refresh_unusable':
      return tMain('main.errChatgptSignInAgain')
    case 'not_signed_in':
      return tMain('main.errChatgptNotSignedIn')
    case 'network':
      return tMain('main.errChatgptNetwork')
    case 'storage_unavailable':
      return tMain('main.errChatgptStorage')
    case 'server': {
      const detail = error.message.replace(/^server:?\s*/, '')
      return tMain('main.errChatgptServer', { detail: detail || '—' })
    }
  }
}
