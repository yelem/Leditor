/**
 * Wires the ChatGPT session manager to Electron: OS-encrypted storage in
 * userData, the system browser, and OpenAI's discovery document / JWKS.
 */

import { app, safeStorage, shell } from 'electron'
import { join } from 'node:path'
import type { JWTVerifyGetKey } from 'jose'
import { tMain } from '../../i18n'
import { getSettings } from '../settings'
import { canKeepSecrets } from '../secure-storage'
import { AUTHORIZE_URL } from './constants'
import { type Discovery, fetchDiscovery, remoteKeySet } from './oauth'
import { ChatGptSessions } from './session'
import { CredentialStore } from './store'
import { getChatGptRuntime, setChatGptRuntime } from './runtime'

let discovery: Promise<Discovery> | null = null
const keySets = new Map<string, JWTVerifyGetKey>()

export function initChatGpt(): void {
  const store = new CredentialStore(join(app.getPath('userData'), 'chatgpt-auth.bin'), {
    available: canKeepSecrets,
    encrypt: (plain) => safeStorage.encryptString(plain),
    decrypt: (data) => safeStorage.decryptString(data)
  })
  const fetchFn = (url: string, init?: RequestInit): Promise<Response> => fetch(url, init)
  const sessions = new ChatGptSessions({
    store,
    fetch: fetchFn,
    knownProfiles: async () =>
      new Set((await getSettings()).ai.profiles.filter((p) => p.kind === 'chatgpt-plan').map((p) => p.id)),
    // Only the official authorization page is ever opened from here.
    openBrowser: async (url) => {
      if (!url.startsWith(`${AUTHORIZE_URL}?`)) throw new Error('unexpected sign-in URL')
      await shell.openExternal(url)
    },
    discovery: () => {
      discovery ??= fetchDiscovery(fetchFn).catch((error) => {
        discovery = null
        throw error
      })
      return discovery
    },
    keySet: (jwksUri) => {
      let set = keySets.get(jwksUri)
      if (!set) {
        set = remoteKeySet(jwksUri)
        keySets.set(jwksUri, set)
      }
      return set
    },
    pages: {
      get success() {
        return { status: 200, title: tMain('main.chatgptCallbackOkTitle'), body: tMain('main.chatgptCallbackOkBody') }
      },
      get failure() {
        return { status: 400, title: tMain('main.chatgptCallbackFailTitle'), body: tMain('main.chatgptCallbackFailBody') }
      },
      get notFound() {
        return { status: 404, title: 'Not found', body: '' }
      }
    }
  })
  setChatGptRuntime({
    sessions,
    fetch: fetchFn,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms))
  })
}

export function chatGptSessions(): ChatGptSessions {
  return getChatGptRuntime().sessions
}
