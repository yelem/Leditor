/**
 * Secure storage for AI API keys.
 *
 * Keys are encrypted with Electron safeStorage (the OS keychain) and stored
 * in userData/ai-keys.bin as an encrypted JSON object { profileId: key }.
 * Where the system keeps no secrets, they are held in memory until the program
 * is closed. Keys exist only in main and are never passed to the renderer.
 */

import { app, safeStorage } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { AiProfile, AiProviderKind, AiSettings } from '@shared/ai-types'
import { canKeepSecrets } from './secure-storage'
import { tMain } from '../i18n'

function keysFilePath(): string {
  return join(app.getPath('userData'), 'ai-keys.bin')
}

/** Profile ids are UUIDs; anything else (`__proto__` included) is refused. */
function safeProfileId(profileId: unknown): string {
  if (typeof profileId !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(profileId)) {
    throw new Error(tMain('main.errBadProfileId', { id: JSON.stringify(profileId).slice(0, 80) }))
  }
  return profileId
}

/** Keys of this run, where they cannot be saved. */
const unsaved = new Map<string, string>()

/** The saved keys; null when there is a file but it cannot be read. */
async function readAll(): Promise<Record<string, string> | null> {
  try {
    // The file first: with no keys saved the system keychain is left alone.
    const encrypted = await fs.readFile(keysFilePath())
    if (!canKeepSecrets()) return null
    const json = safeStorage.decryptString(encrypted)
    const parsed: unknown = JSON.parse(json)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : null
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? {} : null
  }
}

async function writeAll(map: Record<string, string>): Promise<void> {
  const encrypted = safeStorage.encryptString(JSON.stringify(map))
  // Atomic: a crash mid-write of a direct write would corrupt all keys at once.
  // Callers hold the settings lock, so the fixed temp name is never shared.
  const target = keysFilePath()
  const tmp = `${target}.tmp`
  await fs.writeFile(tmp, encrypted)
  await fs.rename(tmp, target)
}

export const isKeyStorageAvailable = canKeepSecrets

export async function setKey(profileId: string, key: string): Promise<void> {
  const id = safeProfileId(profileId)
  if (!canKeepSecrets()) {
    if (key) unsaved.set(id, key)
    else unsaved.delete(id)
    return
  }
  const saved = await readAll()
  // Not written over: the other keys may be readable again later.
  if (!saved) await fs.rename(keysFilePath(), `${keysFilePath()}.${Date.now()}.unreadable`)
  const map = saved ?? {}
  if (key) map[id] = key
  else delete map[id]
  await writeAll(map)
}

export async function getKey(profileId: string): Promise<string | null> {
  const id = safeProfileId(profileId)
  const held = unsaved.get(id)
  if (held !== undefined) return held
  const map = await readAll()
  return map && Object.hasOwn(map, id) ? map[id] : null
}

export async function hasKey(profileId: string): Promise<boolean> {
  const key = await getKey(profileId)
  return typeof key === 'string' && key.length > 0
}

export async function deleteKey(profileId: string): Promise<void> {
  const id = safeProfileId(profileId)
  unsaved.delete(id)
  const map = await readAll()
  if (map && Object.hasOwn(map, id)) {
    delete map[id]
    await writeAll(map)
  }
}

/**
 * Would a stored key still go to the endpoint it was saved for? An anthropic
 * profile always talks to the official API (baseUrl unused); otherwise the
 * address must match, ignoring a trailing slash as the provider does.
 */
export function sameKeyEndpoint(
  saved: Pick<AiProfile, 'kind' | 'baseUrl'>,
  next: { kind: AiProviderKind; baseUrl?: string }
): boolean {
  if (saved.kind !== next.kind) return false
  if (next.kind === 'anthropic') return true
  const trim = (url: string): string => url.trim().replace(/\/+$/, '')
  return trim(saved.baseUrl) === trim(next.baseUrl ?? '')
}

/**
 * Drop the stored keys that a settings change would send somewhere else: a
 * profile whose endpoint changed, or one that is gone. The settings arrive
 * from the renderer, so without this a changed address on a saved profile
 * would quietly receive that profile's key on the next request.
 */
export async function forgetKeysOfChangedProfiles(
  before: AiSettings,
  after: AiSettings
): Promise<void> {
  for (const old of before.profiles) {
    const next = after.profiles.find((p) => p.id === old.id)
    if (!next || !sameKeyEndpoint(old, next)) {
      await deleteKey(old.id).catch(() => undefined)
    }
  }
}
