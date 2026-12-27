/**
 * ChatGPT sessions of AI profiles: sign-in, token renewal and sign-out.
 *
 * Free of Electron (dependencies are injected) so it can be tested with fake
 * OAuth servers; instance.ts wires the real browser, storage and fetch.
 *
 * Renewal: refresh tokens rotate on use, so for one profile there is never
 * more than one refresh in flight — concurrent requests (three proofreading
 * chunks at once) share it. Sign-out bumps a generation counter and aborts the
 * profile's requests; a refresh that finishes after that is thrown away
 * instead of bringing the session back.
 */

import type { JWTVerifyGetKey } from 'jose'
import type { ChatGptSignOutResult, ChatGptStatus } from '@shared/ai-types'
import { PREFERRED_PORT, REFRESH_MARGIN_MS, SIGN_IN_TIMEOUT_MS } from './constants'
import {
  type AuthAttempt,
  type CallbackResult,
  type Discovery,
  type FetchLike,
  ChatGptAuthError,
  buildAuthorizeUrl,
  exchangeCode,
  grantedScopes,
  hasPlanScope,
  newAttempt,
  refreshTokens,
  revokeRefreshToken,
  validateCallback,
  verifyIdToken
} from './oauth'
import { type CallbackDecision, type CallbackPage, type Loopback, startLoopback } from './loopback'
import { type CredentialStore, type TokenSet, isSafeProfileId } from './store'

export interface SessionDeps {
  store: CredentialStore
  fetch: FetchLike
  openBrowser: (url: string) => Promise<void>
  discovery: () => Promise<Discovery>
  keySet: (jwksUri: string) => JWTVerifyGetKey
  pages: { success: CallbackPage; failure: CallbackPage; notFound: CallbackPage }
  /** Ids of the ChatGPT profiles in the settings. */
  knownProfiles?: () => Promise<Set<string>>
  now?: () => number
  preferredPort?: number
  timeoutMs?: number
}

export interface SignInResult extends ChatGptStatus {
  /** First sign-in with plan usage on this registration: show the notice. */
  firstPlanUse: boolean
}

export class ChatGptSessions {
  private refreshing = new Map<string, Promise<string>>()
  private generation = new Map<string, number>()
  private aborters = new Map<string, AbortController>()
  private pending: { profileId: string; loopback: Loopback<CallbackResult> } | null = null

  constructor(private readonly deps: SessionDeps) {
    // Sign-ins left behind by a profile that was never saved (editor cancelled,
    // app closed) are dropped when the file is first read. Not at the start of
    // the app: reading it takes the system keychain, and macOS may ask for a
    // password then, which makes sense only once the assistant is in use.
    deps.store.onRead = (ids) => void this.forgetUnknown(ids).catch(() => undefined)
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private gen(profileId: string): number {
    return this.generation.get(profileId) ?? 0
  }

  /**
   * Aborted when the profile signs out: requests combine it with their own
   * signal so a sign-out stops them mid-stream.
   */
  signalFor(profileId: string): AbortSignal {
    let ctl = this.aborters.get(profileId)
    if (!ctl || ctl.signal.aborted) {
      ctl = new AbortController()
      this.aborters.set(profileId, ctl)
    }
    return ctl.signal
  }

  async status(profileId: string): Promise<ChatGptStatus> {
    const storageAvailable = this.deps.store.available()
    const reg = isSafeProfileId(profileId) ? await this.deps.store.get(profileId) : undefined
    return {
      storageAvailable,
      registered: !!reg,
      signedIn: !!reg?.tokens,
      email: reg?.email,
      planEnabled: !!reg?.tokens && hasPlanScope(reg.tokens.scopes),
      needsSignIn: !!reg?.needsSignIn
    }
  }

  /** Cancel a sign-in waiting for the browser. */
  cancelSignIn(): void {
    this.pending?.loopback.cancel()
  }

  async signIn(profileId: string): Promise<SignInResult> {
    if (!isSafeProfileId(profileId)) throw new ChatGptAuthError('server', 'bad profile id')
    if (!this.deps.store.available()) throw new ChatGptAuthError('storage_unavailable')
    // One attempt at a time: a second click replaces the first.
    this.cancelSignIn()

    const store = this.deps.store
    const hostId = await store.hostId()
    const reg = await store.get(profileId)
    const planWasEnabled = !!reg?.tokens && hasPlanScope(reg.tokens.scopes)
    const reconsent = !!reg && !!reg.tokens && !planWasEnabled

    let attempt: AuthAttempt | null = null
    const decide = (query: URLSearchParams): CallbackDecision<CallbackResult> => {
      if (!attempt) return { kind: 'ignore', page: this.deps.pages.notFound }
      try {
        return { kind: 'done', value: validateCallback(query, attempt), page: this.deps.pages.success }
      } catch (error) {
        if (error instanceof ChatGptAuthError && error.code === 'state_mismatch') {
          return { kind: 'ignore', page: this.deps.pages.failure }
        }
        return { kind: 'fail', error: error as Error, page: this.deps.pages.failure }
      }
    }
    const loopback = await startLoopback<CallbackResult>({
      preferredPort: this.deps.preferredPort ?? PREFERRED_PORT,
      timeoutMs: this.deps.timeoutMs ?? SIGN_IN_TIMEOUT_MS,
      decide,
      notFound: this.deps.pages.notFound
    })
    this.pending = { profileId, loopback }
    try {
      const current: AuthAttempt = newAttempt(loopback.redirectUri, reg?.clientId ?? null)
      attempt = current
      const url = buildAuthorizeUrl(current, {
        hostId,
        // After a sign-out the hint is gone, as the docs ask.
        idTokenHint: reg?.idToken,
        loginHint: reg?.email,
        reconsent
      })
      await this.deps.openBrowser(url)
      const callback = await loopback.result

      const tokens = await exchangeCode(this.deps.fetch, current, callback)
      if (!tokens.id_token) throw new ChatGptAuthError('id_token_invalid')
      const { jwksUri } = await this.deps.discovery()
      const identity = await verifyIdToken(
        tokens.id_token,
        this.deps.keySet(jwksUri),
        callback.clientId,
        current.nonce,
        new Date(this.now())
      )
      // A returning registration must come back as the same account.
      if (reg && reg.subject && reg.subject !== identity.subject) {
        throw new ChatGptAuthError('account_mismatch')
      }
      if (!tokens.refresh_token) throw new ChatGptAuthError('server', 'no refresh token in reply')
      const scopes = grantedScopes(tokens, callback.scope)
      const planEnabled = hasPlanScope(scopes)
      const received = this.now()
      const tokenSet: TokenSet = {
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        expiresAt: received + (tokens.expires_in ?? 3600) * 1000,
        scopes,
        savedAt: received
      }
      // A new sign-in supersedes anything in flight for the old tokens.
      this.generation.set(profileId, this.gen(profileId) + 1)
      const firstPlanUse = await store.update((d) => {
        const prev = d.profiles[profileId]
        const first = planEnabled && !prev?.welcomed
        d.profiles[profileId] = {
          clientId: callback.clientId,
          subject: identity.subject,
          email: identity.email ?? prev?.email,
          idToken: tokens.id_token,
          tokens: tokenSet,
          needsSignIn: false,
          welcomed: !!prev?.welcomed || planEnabled
        }
        return first
      })
      return { ...(await this.status(profileId)), firstPlanUse }
    } finally {
      loopback.cancel()
      if (this.pending?.loopback === loopback) this.pending = null
    }
  }

  /**
   * A valid access token for the profile, renewed when it is close to
   * expiry. `force` renews even a fresh one (after the API rejected it).
   */
  async accessToken(profileId: string, force = false): Promise<string> {
    const reg = await this.deps.store.get(profileId)
    if (!reg?.tokens) {
      throw new ChatGptAuthError(reg?.needsSignIn ? 'refresh_unusable' : 'not_signed_in')
    }
    if (!force && reg.tokens.expiresAt - REFRESH_MARGIN_MS > this.now()) return reg.tokens.accessToken
    const inflight = this.refreshing.get(profileId)
    if (inflight) return inflight
    const p = this.refresh(profileId).finally(() => this.refreshing.delete(profileId))
    this.refreshing.set(profileId, p)
    return p
  }

  private async refresh(profileId: string): Promise<string> {
    const startGen = this.gen(profileId)
    const reg = await this.deps.store.get(profileId)
    if (!reg?.tokens) throw new ChatGptAuthError('not_signed_in')
    let tokens
    try {
      tokens = await refreshTokens(this.deps.fetch, reg.clientId, reg.tokens.refreshToken)
    } catch (error) {
      if (
        error instanceof ChatGptAuthError &&
        (error.code === 'refresh_unusable' || error.code === 'invalid_client') &&
        this.gen(profileId) === startGen
      ) {
        // Terminal: clear the tokens, keep the registration for the next
        // sign-in. Temporary failures (network, 5xx) keep everything.
        await this.deps.store.update((d) => {
          const r = d.profiles[profileId]
          if (r) {
            delete r.tokens
            r.needsSignIn = true
          }
        })
      }
      throw error
    }
    // Signed out (or in again) while this was in flight: discard.
    if (this.gen(profileId) !== startGen) throw new ChatGptAuthError('cancelled', 'session changed')
    const received = this.now()
    const next: TokenSet = {
      accessToken: tokens.access_token,
      // Rotation: the reply's replacement is the only valid one now.
      refreshToken: tokens.refresh_token ?? reg.tokens.refreshToken,
      expiresAt: received + (tokens.expires_in ?? 3600) * 1000,
      scopes: tokens.scope ? grantedScopes(tokens) : reg.tokens.scopes,
      savedAt: received
    }
    await this.deps.store.update((d) => {
      const r = d.profiles[profileId]
      if (r && this.gen(profileId) === startGen) {
        r.tokens = next
        r.needsSignIn = false
      }
    })
    if (this.gen(profileId) !== startGen) throw new ChatGptAuthError('cancelled', 'session changed')
    return next.accessToken
  }

  /**
   * Sign out locally: stop the profile's requests, try to revoke the
   * renewable session at OpenAI, then clear the tokens and the ID token. The
   * registration (client id, account) stays for a later sign-in unless
   * `forget` — the profile itself is gone.
   */
  async signOut(profileId: string, forget = false): Promise<ChatGptSignOutResult> {
    if (!isSafeProfileId(profileId)) return { revoked: false }
    if (this.pending?.profileId === profileId) this.cancelSignIn()
    this.generation.set(profileId, this.gen(profileId) + 1)
    this.aborters.get(profileId)?.abort(new ChatGptAuthError('not_signed_in'))
    this.aborters.delete(profileId)

    const reg = await this.deps.store.get(profileId)
    let revoked = false
    if (reg?.tokens?.refreshToken) {
      try {
        const { revocationEndpoint } = await this.deps.discovery()
        if (revocationEndpoint) {
          revoked = await revokeRefreshToken(
            this.deps.fetch,
            revocationEndpoint,
            reg.clientId,
            reg.tokens.refreshToken
          )
        }
      } catch {
        revoked = false
      }
    }
    if (reg && this.deps.store.available()) {
      await this.deps.store.update((d) => {
        if (forget) {
          delete d.profiles[profileId]
          return
        }
        const r = d.profiles[profileId]
        if (r) {
          delete r.tokens
          delete r.idToken
          r.needsSignIn = false
        }
      })
    }
    return { revoked }
  }

  /** Drop records of profiles that no longer exist (or are no longer ChatGPT). */
  private async forgetUnknown(ids: string[]): Promise<void> {
    const known = await this.deps.knownProfiles?.()
    if (!known) return
    for (const id of ids) {
      if (!known.has(id)) await this.signOut(id, true).catch(() => undefined)
    }
  }
}
