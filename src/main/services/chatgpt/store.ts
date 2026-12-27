/**
 * Encrypted storage of ChatGPT sign-in records.
 *
 * One file in userData, encrypted with Electron safeStorage like the API keys
 * (ai-keys.ts), outside settings.json, projects, backups and exports. Without
 * OS encryption nothing is written: secrets are never stored as plain text.
 *
 * The file holds this installation's stable host id and, per AI profile, the
 * app registration (issued client id, verified account) and its tokens.
 * Signing out drops the tokens but keeps the registration, so the next
 * sign-in reuses the same client instead of registering a new one.
 */

import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { ChatGptAuthError } from './oauth'

export interface TokenSet {
  accessToken: string
  refreshToken: string
  /** Epoch ms when the access token expires. */
  expiresAt: number
  scopes: string[]
  /** Epoch ms when these tokens were received. */
  savedAt: number
}

export interface Registration {
  /** Issued client id (oaiapp_…), bound to the account and workspace. */
  clientId: string
  /** Verified `sub` of the account. */
  subject: string
  email?: string
  /** Kept for id_token_hint on the next sign-in; dropped on sign-out. */
  idToken?: string
  tokens?: TokenSet
  /** The refresh token stopped working; the user has to sign in again. */
  needsSignIn?: boolean
  /** The "using your ChatGPT plan" notice was shown once. */
  welcomed?: boolean
}

export interface StoreData {
  /** urn:uuid:… — created once per installation, never user-identifying. */
  hostId: string
  profiles: Record<string, Registration>
}

/** OS encryption, injectable for tests. */
export interface Cipher {
  available: () => boolean
  encrypt: (plain: string) => Buffer
  decrypt: (data: Buffer) => string
}

/** Profile ids are UUIDs; anything else (`__proto__` included) is refused. */
export function isSafeProfileId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(id)
}

export class CredentialStore {
  private cache: StoreData | null = null
  /** Told once, when the saved file has been read: whose sign-ins were in it. */
  onRead?: (profileIds: string[]) => void
  /** Writes run one at a time, in order (refreshes and sign-outs overlap). */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly filePath: string,
    private readonly cipher: Cipher
  ) {}

  available(): boolean {
    return this.cipher.available()
  }

  private async load(): Promise<StoreData> {
    if (this.cache) return this.cache
    let data: StoreData = { hostId: '', profiles: {} }
    // The file first: with nothing saved the keychain is left alone. macOS asks
    // for a password when an updated app that is not signed reaches for it.
    const saved = await fs.readFile(this.filePath).catch(() => null)
    if (saved && this.cipher.available()) {
      try {
        const parsed = JSON.parse(this.cipher.decrypt(saved)) as StoreData
        if (parsed && typeof parsed === 'object') {
          data = {
            hostId: typeof parsed.hostId === 'string' ? parsed.hostId : '',
            profiles:
              parsed.profiles && typeof parsed.profiles === 'object'
                ? Object.fromEntries(
                    Object.entries(parsed.profiles).filter(([id]) => isSafeProfileId(id))
                  )
                : {}
          }
        }
      } catch {
        /* unreadable — start empty */
      }
    }
    // Two callers may get here at once: the first one tells.
    const first = !this.cache
    this.cache ??= data
    const ids = Object.keys(this.cache.profiles)
    if (first && ids.length > 0) this.onRead?.(ids)
    return this.cache
  }

  private async persist(data: StoreData): Promise<void> {
    if (!this.cipher.available()) throw new ChatGptAuthError('storage_unavailable')
    const encrypted = this.cipher.encrypt(JSON.stringify(data))
    const tmp = `${this.filePath}.tmp`
    await fs.writeFile(tmp, encrypted, { mode: 0o600 })
    await fs.rename(tmp, this.filePath)
    this.cache = data
  }

  /** Read-modify-write under the queue; the mutator returns its result. */
  update<T>(mutate: (data: StoreData) => T): Promise<T> {
    const run = async (): Promise<T> => {
      const current = await this.load()
      // Work on a copy so a failed write leaves the cache as it was on disk.
      const next: StoreData = JSON.parse(JSON.stringify(current)) as StoreData
      const result = mutate(next)
      await this.persist(next)
      return result
    }
    const p = this.queue.then(run, run)
    this.queue = p.catch(() => undefined)
    return p
  }

  async get(profileId: string): Promise<Registration | undefined> {
    if (!isSafeProfileId(profileId)) return undefined
    await this.queue
    const data = await this.load()
    const reg = Object.hasOwn(data.profiles, profileId) ? data.profiles[profileId] : undefined
    return reg ? (JSON.parse(JSON.stringify(reg)) as Registration) : undefined
  }

  /** The installation's host id, created and saved on first use. */
  async hostId(): Promise<string> {
    await this.queue
    const data = await this.load()
    if (data.hostId) return data.hostId
    return this.update((d) => {
      if (!d.hostId) d.hostId = `urn:uuid:${randomUUID()}`
      return d.hostId
    })
  }
}
