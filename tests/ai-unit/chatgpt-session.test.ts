import { test, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as net from 'node:net'
import * as os from 'node:os'
import * as path from 'node:path'
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWK } from 'jose'
import { ChatGptSessions } from '../../src/main/services/chatgpt/session'
import { CredentialStore } from '../../src/main/services/chatgpt/store'
import {
  ChatGptAuthError,
  buildAuthorizeUrl,
  newAttempt,
  pkceChallenge,
  validateCallback,
  verifyIdToken
} from '../../src/main/services/chatgpt/oauth'
import { describeAuthError } from '../../src/main/services/chatgpt/errors'

const ISSUER = 'https://auth.openai.com'
const TOKEN_URL = 'https://auth.openai.com/api/accounts/oauth/token'
const REVOKE_URL = 'https://auth.openai.com/oauth/revoke'
const JWKS_URL = 'https://auth.openai.com/.well-known/jwks.json'
const PLAN_SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct'

let privateKey: CryptoKey
let jwk: JWK

before(async () => {
  const pair = await generateKeyPair('RS256')
  privateKey = pair.privateKey as CryptoKey
  jwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256' }
})

async function idToken(claims: Record<string, unknown>, opts: { aud: string; exp?: number } = { aud: 'oaiapp_1' }): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  return new SignJWT({ email: 'writer@example.com', ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(ISSUER)
    .setAudience(opts.aud)
    .setSubject((claims.sub as string) ?? 'user-1')
    .setIssuedAt(now)
    .setExpirationTime(opts.exp ?? now + 3600)
    .sign(privateKey)
}

// ------------------------------------------------------- fake OpenAI auth --

interface FakeAuth {
  /** Scopes granted at code exchange. */
  scope: string
  /** client_id the callback returns for a new registration (null: omitted). */
  issuedClientId: string | null
  /** Override the callback query (tamper tests). */
  tamper?: (q: URLSearchParams) => void
  /** Subject in the next ID token. */
  sub: string
  /** Nonce override for the ID token (tamper). */
  badNonce?: boolean
  refreshes: number
  refreshReply: () => Response | Promise<Response>
  revokes: number
  revokeReply: () => Response
  lastAuthorize?: URL
  tokenForms: URLSearchParams[]
}

let auth: FakeAuth
let tmp: string
let store: CredentialStore
let sessions: ChatGptSessions
let encrypted = true

function freshAuth(): FakeAuth {
  return {
    scope: PLAN_SCOPES,
    issuedClientId: 'oaiapp_1',
    sub: 'user-1',
    refreshes: 0,
    refreshReply: () => tokenReply('acc-r', 'ref-r'),
    revokes: 0,
    revokeReply: () => new Response('', { status: 200 }),
    tokenForms: []
  }
}

function tokenReply(access: string, refresh: string, extra: Record<string, unknown> = {}): Response {
  return new Response(
    JSON.stringify({ access_token: access, refresh_token: refresh, token_type: 'Bearer', expires_in: 3600, ...extra }),
    { status: 200 }
  )
}

let pendingNonce = ''

async function fakeFetch(url: string, init?: RequestInit): Promise<Response> {
  assert.equal(init?.redirect, 'error', 'auth requests must not follow redirects')
  assert.ok(url.startsWith('https://auth.openai.com/'), 'auth request to ' + url)
  const form = new URLSearchParams(String(init?.body ?? ''))
  if (url === TOKEN_URL) {
    auth.tokenForms.push(form)
    if (form.get('grant_type') === 'authorization_code') {
      const clientId = form.get('client_id')!
      return tokenReply('acc-1', 'ref-1', {
        scope: auth.scope,
        id_token: await idToken({ nonce: auth.badNonce ? 'wrong' : pendingNonce, sub: auth.sub }, { aud: clientId })
      })
    }
    auth.refreshes++
    return auth.refreshReply()
  }
  if (url === REVOKE_URL) {
    auth.revokes++
    return auth.revokeReply()
  }
  throw new Error('unexpected ' + url)
}

/** The "browser": checks the authorize URL and follows the redirect. */
async function fakeBrowser(urlText: string): Promise<void> {
  const url = new URL(urlText)
  auth.lastAuthorize = url
  pendingNonce = url.searchParams.get('nonce')!
  const redirect = new URL(url.searchParams.get('redirect_uri')!)
  const q = new URLSearchParams({ code: 'code-1', state: url.searchParams.get('state')!, scope: auth.scope })
  if (url.searchParams.get('client_id') === 'dynamic_agent_client' && auth.issuedClientId) {
    q.set('client_id', auth.issuedClientId)
  }
  auth.tamper?.(q)
  redirect.search = q.toString()
  // Like a real browser, after the app has started listening.
  setTimeout(() => void fetch(redirect).catch(() => undefined), 5)
}

function makeSessions(preferredPort = 0, knownProfiles?: () => Promise<Set<string>>): ChatGptSessions {
  return new ChatGptSessions({
    store,
    fetch: fakeFetch,
    openBrowser: fakeBrowser,
    knownProfiles,
    discovery: async () => ({ jwksUri: JWKS_URL, revocationEndpoint: REVOKE_URL }),
    keySet: () => createLocalJWKSet({ keys: [jwk] }),
    pages: {
      success: { status: 200, title: 'ok', body: '' },
      failure: { status: 400, title: 'fail', body: '' },
      notFound: { status: 404, title: 'nf', body: '' }
    },
    preferredPort,
    timeoutMs: 3000
  })
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'leditor-chatgpt-'))
  encrypted = true
  store = new CredentialStore(path.join(tmp, 'auth.bin'), {
    available: () => encrypted,
    encrypt: (s) => Buffer.from('ENC:' + Buffer.from(s).toString('base64')),
    decrypt: (b) => Buffer.from(b.toString().slice(4), 'base64').toString()
  })
  auth = freshAuth()
  sessions = makeSessions()
})

const PROFILE = '11111111-2222-3333-4444-555555555555'

// ------------------------------------------------------------------ tests --

test('authorize URL: first registration vs returning sign-in', () => {
  const first = newAttempt('http://127.0.0.1:1455/auth/callback', null)
  const u1 = new URL(buildAuthorizeUrl(first, { hostId: 'urn:uuid:h' }))
  assert.equal(u1.origin + u1.pathname, 'https://auth.openai.com/api/accounts/authorize')
  const q1 = u1.searchParams
  assert.equal(q1.get('client_id'), 'dynamic_agent_client')
  assert.equal(q1.get('agent_name_hint'), 'Leditor')
  assert.equal(q1.get('ext_agent_host_id'), 'urn:uuid:h')
  assert.equal(q1.get('scope'), PLAN_SCOPES)
  assert.equal(q1.get('resource'), 'https://api.openai.com/v1')
  assert.equal(q1.get('code_challenge_method'), 'S256')
  assert.equal(q1.get('code_challenge'), pkceChallenge(first.verifier))
  assert.equal(q1.get('response_type'), 'code')
  assert.equal(q1.has('id_token_hint'), false)

  const again = newAttempt('http://127.0.0.1:5000/auth/callback', 'oaiapp_1')
  const q2 = new URL(buildAuthorizeUrl(again, { hostId: 'urn:uuid:h', idTokenHint: 'IDT', loginHint: 'a@b.c' })).searchParams
  assert.equal(q2.get('client_id'), 'oaiapp_1')
  assert.equal(q2.has('agent_name_hint'), false)
  assert.equal(q2.get('id_token_hint'), 'IDT')
  assert.equal(q2.get('login_hint'), 'a@b.c')
  assert.notEqual(again.state, first.state)
  assert.notEqual(again.nonce, first.nonce)
})

test('callback validation: state, denial, client id rules', () => {
  const a = newAttempt('http://127.0.0.1:1/auth/callback', null)
  const q = (o: Record<string, string>): URLSearchParams => new URLSearchParams(o)
  const code = (fn: () => unknown): string => {
    try {
      fn()
      return 'ok'
    } catch (e) {
      return (e as ChatGptAuthError).code
    }
  }
  assert.equal(code(() => validateCallback(q({ state: 'x', code: 'c', client_id: 'oaiapp_1' }), a)), 'state_mismatch')
  assert.equal(code(() => validateCallback(q({ state: a.state, error: 'access_denied' }), a)), 'denied')
  assert.equal(code(() => validateCallback(q({ state: a.state, code: 'c' }), a)), 'registration_incomplete')
  assert.equal(code(() => validateCallback(q({ state: a.state, code: 'c', client_id: 'dynamic_agent_client' }), a)), 'registration_incomplete')
  assert.equal(validateCallback(q({ state: a.state, code: 'c', client_id: 'oaiapp_9' }), a).clientId, 'oaiapp_9')
  const r = newAttempt('http://127.0.0.1:1/auth/callback', 'oaiapp_1')
  assert.equal(validateCallback(q({ state: r.state, code: 'c' }), r).clientId, 'oaiapp_1')
  assert.equal(code(() => validateCallback(q({ state: r.state, code: 'c', client_id: 'oaiapp_2' }), r)), 'client_mismatch')
})

test('ID token: signature, audience, nonce, expiry', async () => {
  const keys = createLocalJWKSet({ keys: [jwk] })
  const good = await idToken({ nonce: 'n1' }, { aud: 'oaiapp_1' })
  assert.deepEqual(await verifyIdToken(good, keys, 'oaiapp_1', 'n1'), { subject: 'user-1', email: 'writer@example.com' })
  await assert.rejects(verifyIdToken(good, keys, 'oaiapp_1', 'other'), /id_token_invalid/)
  await assert.rejects(verifyIdToken(good, keys, 'oaiapp_2', 'n1'), /id_token_invalid/)
  const old = await idToken({ nonce: 'n1' }, { aud: 'oaiapp_1', exp: Math.floor(Date.now() / 1000) - 3600 })
  await assert.rejects(verifyIdToken(old, keys, 'oaiapp_1', 'n1'), /id_token_invalid/)
  const other = await generateKeyPair('RS256')
  const forged = await new SignJWT({ nonce: 'n1' })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(ISSUER)
    .setAudience('oaiapp_1')
    .setSubject('user-1')
    .setExpirationTime('1h')
    .sign(other.privateKey)
  await assert.rejects(verifyIdToken(forged, keys, 'oaiapp_1', 'n1'), /id_token_invalid/)
})

test('full sign-in: registration, PKCE exchange, encrypted storage, status without secrets', async () => {
  const result = await sessions.signIn(PROFILE)
  assert.equal(result.signedIn, true)
  assert.equal(result.planEnabled, true)
  assert.equal(result.firstPlanUse, true)
  assert.equal(result.email, 'writer@example.com')
  assert.equal(JSON.stringify(result).includes('acc-1'), false)

  const form = auth.tokenForms[0]
  assert.equal(form.get('grant_type'), 'authorization_code')
  assert.equal(form.get('client_id'), 'oaiapp_1', 'exchange uses the issued id, not dynamic_agent_client')
  assert.equal(form.get('redirect_uri'), auth.lastAuthorize!.searchParams.get('redirect_uri'))
  assert.equal(pkceChallenge(form.get('code_verifier')!), auth.lastAuthorize!.searchParams.get('code_challenge'))
  assert.equal(form.get('resource'), 'https://api.openai.com/v1')
  assert.equal(form.has('client_secret'), false)
  assert.match(auth.lastAuthorize!.searchParams.get('redirect_uri')!, /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/)

  // On disk only encrypted; no token as plain text.
  const raw = fs.readFileSync(path.join(tmp, 'auth.bin'), 'utf8')
  assert.ok(raw.startsWith('ENC:'))
  assert.equal(raw.includes('acc-1'), false)
  assert.equal(raw.includes('ref-1'), false)

  // Second sign-in reuses the registration and host id; no welcome again.
  const hostId = auth.lastAuthorize!.searchParams.get('ext_agent_host_id')
  assert.match(hostId!, /^urn:uuid:[0-9a-f-]{36}$/)
  const again = await sessions.signIn(PROFILE)
  assert.equal(auth.lastAuthorize!.searchParams.get('client_id'), 'oaiapp_1')
  assert.equal(auth.lastAuthorize!.searchParams.get('ext_agent_host_id'), hostId)
  assert.ok(auth.lastAuthorize!.searchParams.get('id_token_hint'))
  assert.equal(again.firstPlanUse, false)
})

test('a restart reads the same session back', async () => {
  await sessions.signIn(PROFILE)
  const reopened = new CredentialStore(path.join(tmp, 'auth.bin'), {
    available: () => true,
    encrypt: (s) => Buffer.from('ENC:' + Buffer.from(s).toString('base64')),
    decrypt: (b) => Buffer.from(b.toString().slice(4), 'base64').toString()
  })
  store = reopened
  const s2 = makeSessions()
  assert.equal((await s2.status(PROFILE)).signedIn, true)
  assert.equal(await s2.accessToken(PROFILE), 'acc-1')
})

test('the saved file is read at the first use, and only then unsaved profiles are dropped', async () => {
  const ORPHAN = '99999999-2222-3333-4444-555555555555'
  await sessions.signIn(PROFILE)
  await sessions.signIn(ORPHAN)

  let decrypted = 0
  store = new CredentialStore(path.join(tmp, 'auth.bin'), {
    available: () => (decrypted++, true),
    encrypt: (s) => Buffer.from('ENC:' + Buffer.from(s).toString('base64')),
    decrypt: (b) => (decrypted++, Buffer.from(b.toString().slice(4), 'base64').toString())
  })
  const s2 = makeSessions(undefined, async () => new Set([PROFILE]))
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(decrypted, 0, 'starting the app must not touch the system keychain')

  assert.equal((await s2.status(PROFILE)).signedIn, true)
  for (let i = 0; i < 100 && (await store.get(ORPHAN)); i++) await new Promise((r) => setTimeout(r, 10))
  assert.equal(await store.get(ORPHAN), undefined)
  assert.equal(await s2.accessToken(PROFILE), 'acc-1')

  // A sign-in made in an editor that is still open is not in the settings yet.
  const FRESH = '88888888-2222-3333-4444-555555555555'
  await s2.signIn(FRESH)
  await new Promise((r) => setTimeout(r, 50))
  assert.equal((await s2.status(FRESH)).signedIn, true)
})

test('consent without the plan scope keeps the sign-in but plan usage is off', async () => {
  auth.scope = 'openid profile email'
  const r = await sessions.signIn(PROFILE)
  assert.equal(r.signedIn, true)
  assert.equal(r.planEnabled, false)
  assert.equal(r.firstPlanUse, false)
  // Re-enabling asks for consent with the full scope set.
  auth.scope = PLAN_SCOPES
  await sessions.signIn(PROFILE)
  assert.equal(auth.lastAuthorize!.searchParams.get('prompt'), 'consent')
  assert.equal(auth.lastAuthorize!.searchParams.get('scope'), PLAN_SCOPES)
  assert.equal((await sessions.status(PROFILE)).planEnabled, true)
})

test('denied, tampered state and wrong nonce: nothing stored', async () => {
  auth.tamper = (q) => {
    q.delete('code')
    q.set('error', 'access_denied')
  }
  await assert.rejects(sessions.signIn(PROFILE), (e: ChatGptAuthError) => e.code === 'denied')

  // A forged callback with the wrong state is ignored; the attempt then times out.
  auth = freshAuth()
  auth.tamper = (q) => q.set('state', 'forged')
  sessions = new ChatGptSessions({ ...(sessions as unknown as { deps: object }).deps, timeoutMs: 300 } as never)
  await assert.rejects(sessions.signIn(PROFILE), (e: ChatGptAuthError) => e.code === 'timeout')

  auth = freshAuth()
  auth.badNonce = true
  sessions = makeSessions()
  await assert.rejects(sessions.signIn(PROFILE), (e: ChatGptAuthError) => e.code === 'id_token_invalid')
  assert.equal((await sessions.status(PROFILE)).signedIn, false)
})

test('returning sign-in as a different account does not replace credentials', async () => {
  await sessions.signIn(PROFILE)
  auth.sub = 'someone-else'
  await assert.rejects(sessions.signIn(PROFILE), (e: ChatGptAuthError) => e.code === 'account_mismatch')
  assert.equal(await sessions.accessToken(PROFILE), 'acc-1')
})

test('cancel while waiting for the browser', async () => {
  sessions = new ChatGptSessions({
    ...(makeSessions() as unknown as { deps: object }).deps,
    openBrowser: async () => setTimeout(() => sessions.cancelSignIn(), 20) as unknown as void
  } as never)
  await assert.rejects(sessions.signIn(PROFILE), (e: ChatGptAuthError) => e.code === 'cancelled')
  assert.match(describeAuthError(new ChatGptAuthError('cancelled')), /cancel|отмен|скасов/i)
})

test('busy preferred port falls back to another loopback port', async () => {
  const blocker = net.createServer()
  await new Promise<void>((r) => blocker.listen(0, '127.0.0.1', () => r()))
  const busy = (blocker.address() as net.AddressInfo).port
  sessions = makeSessions(busy)
  await sessions.signIn(PROFILE)
  const used = new URL(auth.lastAuthorize!.searchParams.get('redirect_uri')!).port
  assert.notEqual(Number(used), busy)
  blocker.close()
})

test('concurrent requests share one refresh; rotated refresh token is saved', async () => {
  await sessions.signIn(PROFILE)
  let t = Date.now()
  sessions = new ChatGptSessions({ ...(sessions as unknown as { deps: object }).deps, now: () => t } as never)
  t += 3600_000 // expired
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  auth.refreshReply = async () => {
    await gate
    return tokenReply('acc-2', 'ref-2')
  }
  const all = Promise.all([sessions.accessToken(PROFILE), sessions.accessToken(PROFILE), sessions.accessToken(PROFILE)])
  await new Promise((r) => setTimeout(r, 20))
  release()
  assert.deepEqual(await all, ['acc-2', 'acc-2', 'acc-2'])
  assert.equal(auth.refreshes, 1)
  const form = auth.tokenForms.at(-1)!
  assert.equal(form.get('grant_type'), 'refresh_token')
  assert.equal(form.get('client_id'), 'oaiapp_1')
  assert.equal(form.get('refresh_token'), 'ref-1')
  assert.equal(form.has('scope'), false)
  // Next refresh uses the replacement.
  t += 3600_000
  auth.refreshReply = () => tokenReply('acc-3', 'ref-3')
  assert.equal(await sessions.accessToken(PROFILE), 'acc-3')
  assert.equal(auth.tokenForms.at(-1)!.get('refresh_token'), 'ref-2')
})

test('sign-out during a refresh: the late refresh does not bring the session back', async () => {
  await sessions.signIn(PROFILE)
  let t = Date.now() + 3600_000
  sessions = new ChatGptSessions({ ...(sessions as unknown as { deps: object }).deps, now: () => t } as never)
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  auth.refreshReply = async () => {
    await gate
    return tokenReply('acc-late', 'ref-late')
  }
  const pending = sessions.accessToken(PROFILE)
  await new Promise((r) => setTimeout(r, 20))
  const signal = sessions.signalFor(PROFILE)
  const out = await sessions.signOut(PROFILE)
  assert.equal(out.revoked, true)
  assert.equal(signal.aborted, true)
  release()
  await assert.rejects(pending)
  const st = await sessions.status(PROFILE)
  assert.equal(st.signedIn, false)
  assert.equal(st.registered, true, 'registration kept for the next sign-in')
  const raw = fs.readFileSync(path.join(tmp, 'auth.bin'), 'utf8')
  const decoded = Buffer.from(raw.slice(4), 'base64').toString()
  assert.equal(decoded.includes('acc-late'), false)
  assert.equal(decoded.includes('ref-1'), false)
  assert.equal(auth.revokes, 1)
  t = t + 1
})

test('unusable refresh token clears tokens and asks to sign in again; network error keeps them', async () => {
  await sessions.signIn(PROFILE)
  let t = Date.now() + 3600_000
  sessions = new ChatGptSessions({ ...(sessions as unknown as { deps: object }).deps, now: () => t } as never)
  auth.refreshReply = () => {
    throw new TypeError('fetch failed')
  }
  await assert.rejects(sessions.accessToken(PROFILE), (e: ChatGptAuthError) => e.code === 'network')
  assert.equal((await sessions.status(PROFILE)).signedIn, true)

  auth.refreshReply = () => new Response(JSON.stringify({ error: 'refresh_token_reused' }), { status: 400 })
  await assert.rejects(sessions.accessToken(PROFILE), (e: ChatGptAuthError) => e.code === 'refresh_unusable')
  const st = await sessions.status(PROFILE)
  assert.equal(st.signedIn, false)
  assert.equal(st.needsSignIn, true)
  t = t + 1
})

test('sign-out reports an unconfirmed revocation; forget drops the registration', async () => {
  await sessions.signIn(PROFILE)
  auth.revokeReply = () => new Response('', { status: 503 })
  const out = await sessions.signOut(PROFILE)
  assert.equal(out.revoked, false)
  assert.equal((await sessions.status(PROFILE)).signedIn, false)
  await sessions.signIn(PROFILE)
  auth.revokeReply = () => new Response('', { status: 200 })
  await sessions.signOut(PROFILE, true)
  assert.equal((await sessions.status(PROFILE)).registered, false)
})

test('without OS encryption nothing is written', async () => {
  encrypted = false
  await assert.rejects(sessions.signIn(PROFILE), (e: ChatGptAuthError) => e.code === 'storage_unavailable')
  assert.equal(fs.existsSync(path.join(tmp, 'auth.bin')), false)
})

test('with no sign-in saved the system keychain is not touched', async () => {
  const touched = (): never => assert.fail('the keychain was asked')
  const empty = new CredentialStore(path.join(tmp, 'never-saved.bin'), {
    available: touched,
    encrypt: touched,
    decrypt: touched
  })
  assert.equal(await empty.get('11111111-1111-4111-8111-111111111111'), undefined)
})
