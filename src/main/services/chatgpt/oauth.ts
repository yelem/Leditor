/**
 * OAuth / OIDC steps of Sign in with ChatGPT, free of Electron so they can be
 * tested with fakes: PKCE, the authorization URL, callback validation, code
 * exchange, refresh, revocation and ID-token verification.
 *
 * Secrets (codes, tokens, verifiers) never go into an Error message: errors
 * carry a stable `code` and, at most, OpenAI's own short diagnostic text.
 */

import { createHash, randomBytes } from 'node:crypto'
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import {
  AGENT_NAME,
  AUTHORIZE_URL,
  DISCOVERY_URL,
  DYNAMIC_CLIENT_ID,
  ISSUER,
  PLAN_SCOPE,
  RESOURCE,
  SCOPES,
  TOKEN_URL,
  isOpenAiAuthHost
} from './constants'

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

/** A failure of the sign-in machinery, with a code the UI can explain. */
export class ChatGptAuthError extends Error {
  constructor(
    readonly code:
      | 'denied'
      | 'state_mismatch'
      | 'client_mismatch'
      | 'registration_incomplete'
      | 'no_code'
      | 'invalid_grant'
      | 'invalid_client'
      | 'refresh_unusable'
      | 'id_token_invalid'
      | 'account_mismatch'
      | 'network'
      | 'server'
      | 'cancelled'
      | 'not_signed_in'
      | 'timeout'
      | 'port_unavailable'
      | 'storage_unavailable',
    detail?: string
  ) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'ChatGptAuthError'
  }
}

/** Codes of a refresh token that can never work again. */
const UNUSABLE_REFRESH = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused'
])

export function base64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function randomToken(bytes = 32): string {
  return base64url(randomBytes(bytes))
}

/** PKCE S256 challenge for a verifier. */
export function pkceChallenge(verifier: string): string {
  return base64url(createHash('sha256').update(verifier).digest())
}

/** One sign-in attempt's single-use values. */
export interface AuthAttempt {
  state: string
  nonce: string
  verifier: string
  redirectUri: string
  /** The issued client id of a returning account; null for a new registration. */
  clientId: string | null
}

export function newAttempt(redirectUri: string, clientId: string | null): AuthAttempt {
  return {
    state: randomToken(),
    nonce: randomToken(),
    verifier: randomToken(48),
    redirectUri,
    clientId
  }
}

export interface AuthorizeOptions {
  hostId: string
  /** Retained ID token of the account (returning sign-in only). */
  idTokenHint?: string
  /** Saved email of the account (returning sign-in only). */
  loginHint?: string
  /** Ask for consent again: re-enabling plan usage after a decline. */
  reconsent?: boolean
}

/** The URL to open in the system browser. */
export function buildAuthorizeUrl(attempt: AuthAttempt, opts: AuthorizeOptions): string {
  const params = new URLSearchParams()
  if (attempt.clientId) {
    params.set('client_id', attempt.clientId)
    if (opts.idTokenHint) params.set('id_token_hint', opts.idTokenHint)
    if (opts.loginHint) params.set('login_hint', opts.loginHint)
    if (opts.reconsent) params.set('prompt', 'consent')
  } else {
    params.set('client_id', DYNAMIC_CLIENT_ID)
    params.set('agent_name_hint', AGENT_NAME)
  }
  params.set('ext_agent_host_id', opts.hostId)
  params.set('response_type', 'code')
  params.set('redirect_uri', attempt.redirectUri)
  params.set('scope', SCOPES.join(' '))
  params.set('resource', RESOURCE)
  params.set('state', attempt.state)
  params.set('nonce', attempt.nonce)
  params.set('code_challenge_method', 'S256')
  params.set('code_challenge', pkceChallenge(attempt.verifier))
  return `${AUTHORIZE_URL}?${params.toString()}`
}

/** What a valid callback yields. */
export interface CallbackResult {
  code: string
  /** The client id to exchange the code with (issued or retained). */
  clientId: string
  /** Scopes the callback reported, if any (the token response decides). */
  scope?: string
}

/**
 * Check the loopback callback's query against the attempt. A wrong state is
 * reported as such so the listener can ignore a stray request and keep
 * waiting for the real one.
 */
export function validateCallback(query: URLSearchParams, attempt: AuthAttempt): CallbackResult {
  if (query.get('state') !== attempt.state) throw new ChatGptAuthError('state_mismatch')
  const error = query.get('error')
  if (error) {
    throw new ChatGptAuthError(error === 'access_denied' ? 'denied' : 'server', error.slice(0, 80))
  }
  const code = query.get('code')
  if (!code) throw new ChatGptAuthError('no_code')
  const returned = query.get('client_id')
  let clientId: string
  if (attempt.clientId) {
    // Reauthorization: the callback may omit the id, but must never swap it.
    if (returned && returned !== attempt.clientId) throw new ChatGptAuthError('client_mismatch')
    clientId = attempt.clientId
  } else {
    if (!returned || returned === DYNAMIC_CLIENT_ID) {
      throw new ChatGptAuthError('registration_incomplete')
    }
    clientId = returned
  }
  return { code, clientId, scope: query.get('scope') ?? undefined }
}

/** The token endpoint's reply (only the fields used). */
export interface TokenResponse {
  access_token: string
  refresh_token?: string
  id_token?: string
  token_type?: string
  expires_in?: number
  scope?: string
}

async function readOAuthError(res: Response): Promise<{ code: string; description: string }> {
  const text = await res.text().catch(() => '')
  try {
    const json = JSON.parse(text) as {
      error?: string | { code?: string; message?: string }
      error_description?: string
    }
    if (typeof json.error === 'string') {
      return { code: json.error, description: json.error_description ?? '' }
    }
    if (json.error && typeof json.error === 'object') {
      return { code: json.error.code ?? '', description: json.error.message ?? '' }
    }
  } catch {
    /* not JSON */
  }
  return { code: '', description: '' }
}

async function postForm(fetchFn: FetchLike, url: string, form: Record<string, string>): Promise<Response> {
  if (!isOpenAiAuthHost(url)) throw new ChatGptAuthError('server', 'unexpected endpoint')
  try {
    return await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams(form).toString(),
      // A token request must never follow a redirect to another host.
      redirect: 'error'
    })
  } catch (error) {
    if (error instanceof ChatGptAuthError) throw error
    throw new ChatGptAuthError('network')
  }
}

function parseTokens(json: unknown): TokenResponse {
  const t = json as Partial<TokenResponse> | null
  if (!t || typeof t.access_token !== 'string' || !t.access_token) {
    throw new ChatGptAuthError('server', 'no access token in reply')
  }
  return t as TokenResponse
}

/** Exchange the authorization code (PKCE, no client secret). */
export async function exchangeCode(
  fetchFn: FetchLike,
  attempt: AuthAttempt,
  callback: CallbackResult
): Promise<TokenResponse> {
  const res = await postForm(fetchFn, TOKEN_URL, {
    grant_type: 'authorization_code',
    client_id: callback.clientId,
    code: callback.code,
    code_verifier: attempt.verifier,
    redirect_uri: attempt.redirectUri,
    resource: RESOURCE
  })
  if (!res.ok) {
    const { code, description } = await readOAuthError(res)
    if (code === 'invalid_grant') throw new ChatGptAuthError('invalid_grant')
    if (code === 'invalid_client') throw new ChatGptAuthError('invalid_client')
    throw new ChatGptAuthError('server', `${res.status} ${code} ${description}`.trim().slice(0, 200))
  }
  return parseTokens(await res.json())
}

/** Renew the access token; the reply carries a replacement refresh token. */
export async function refreshTokens(
  fetchFn: FetchLike,
  clientId: string,
  refreshToken: string
): Promise<TokenResponse> {
  const res = await postForm(fetchFn, TOKEN_URL, {
    grant_type: 'refresh_token',
    client_id: clientId,
    refresh_token: refreshToken,
    resource: RESOURCE
  })
  if (!res.ok) {
    const { code, description } = await readOAuthError(res)
    if (UNUSABLE_REFRESH.has(code)) throw new ChatGptAuthError('refresh_unusable', code)
    if (code === 'invalid_client') throw new ChatGptAuthError('invalid_client')
    if (res.status >= 500) throw new ChatGptAuthError('server', String(res.status))
    // A 4xx without a known code: the token is not accepted — treat as unusable
    // only for 400/401, which is how token endpoints reject a bad grant.
    if (res.status === 400 || res.status === 401) {
      throw new ChatGptAuthError('refresh_unusable', code || String(res.status))
    }
    throw new ChatGptAuthError('server', `${res.status} ${description}`.trim().slice(0, 200))
  }
  return parseTokens(await res.json())
}

/** The provider metadata this flow needs from discovery. */
export interface Discovery {
  jwksUri: string
  revocationEndpoint: string | null
}

export async function fetchDiscovery(fetchFn: FetchLike): Promise<Discovery> {
  let res: Response
  try {
    res = await fetchFn(DISCOVERY_URL, { redirect: 'error' })
  } catch {
    throw new ChatGptAuthError('network')
  }
  if (!res.ok) throw new ChatGptAuthError('server', `discovery ${res.status}`)
  const json = (await res.json()) as { jwks_uri?: string; revocation_endpoint?: string }
  // Both are OpenAI's own; anything else is refused rather than trusted.
  if (!json.jwks_uri || !isOpenAiAuthHost(json.jwks_uri)) {
    throw new ChatGptAuthError('server', 'discovery without a usable jwks_uri')
  }
  const revocation =
    json.revocation_endpoint && isOpenAiAuthHost(json.revocation_endpoint)
      ? json.revocation_endpoint
      : null
  return { jwksUri: json.jwks_uri, revocationEndpoint: revocation }
}

export function remoteKeySet(jwksUri: string): JWTVerifyGetKey {
  return createRemoteJWKSet(new URL(jwksUri))
}

/** Verified identity from the ID token. */
export interface VerifiedIdentity {
  subject: string
  email?: string
}

/**
 * Verify the ID token: signature by OpenAI's JWKS, issuer, audience (the
 * issued client id), expiry and the attempt's nonce.
 */
export async function verifyIdToken(
  idToken: string,
  keys: JWTVerifyGetKey,
  clientId: string,
  nonce: string,
  currentDate?: Date
): Promise<VerifiedIdentity> {
  try {
    const { payload } = await jwtVerify(idToken, keys, {
      issuer: ISSUER,
      audience: clientId,
      currentDate,
      clockTolerance: 60
    })
    if (payload.nonce !== nonce) throw new Error('nonce')
    if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('sub')
    if (typeof payload.exp !== 'number') throw new Error('exp')
    return {
      subject: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : undefined
    }
  } catch {
    // jose's messages can quote claims; keep the error opaque.
    throw new ChatGptAuthError('id_token_invalid')
  }
}

export function grantedScopes(tokens: TokenResponse, callbackScope?: string): string[] {
  const raw = tokens.scope ?? callbackScope ?? ''
  return raw.split(/[\s+]+/).filter(Boolean)
}

export function hasPlanScope(scopes: string[]): boolean {
  return scopes.includes(PLAN_SCOPE)
}

/**
 * Revoke the renewable session. True when OpenAI confirmed (an empty 200,
 * also for an already-invalid token); network failures and 5xx are retried a
 * few times with backoff.
 */
export async function revokeRefreshToken(
  fetchFn: FetchLike,
  endpoint: string,
  clientId: string,
  refreshToken: string,
  delays: number[] = [500, 1500]
): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await postForm(fetchFn, endpoint, {
        token: refreshToken,
        token_type_hint: 'refresh_token',
        client_id: clientId
      })
      if (res.ok) return true
      if (res.status < 500) return false
    } catch {
      /* network — retry below */
    }
    if (attempt >= delays.length) return false
    await new Promise((r) => setTimeout(r, delays[attempt]))
  }
}
