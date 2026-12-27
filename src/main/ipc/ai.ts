/**
 * AI IPC handlers. Resolve the active profile + key, create a provider and
 * proxy the calls. Chat streaming goes through 'ai:stream' events.
 * Keys come from safeStorage and are never passed to the renderer.
 */

import { ipcMain } from 'electron'
import { IpcChannels } from '@shared/ipc-contract'
import {
  type AiChatMessage,
  type AiGrammarProgress,
  type AiModelInfo,
  type AiProfileDraft,
  type AiTestResult,
  type ChatGptSignOutResult,
  type ChatGptStatus,
  type GrammarEdit
} from '@shared/ai-types'
import { getSettings, withSettingsLock } from '../services/settings'
import { createProvider, type AiProvider } from '../services/ai-provider'
import { EmptyReplyError, READING_REASONING } from '../services/ai-base'
import {
  deleteKey,
  getKey,
  hasKey,
  isKeyStorageAvailable,
  sameKeyEndpoint,
  setKey
} from '../services/ai-keys'
import { tMain } from '../i18n'
import { chatGptSessions } from '../services/chatgpt/instance'
import { describeAuthError } from '../services/chatgpt/errors'
import { isSafeProfileId } from '../services/chatgpt/store'

/** Create a provider from the active saved profile. */
async function activeProvider(): Promise<AiProvider> {
  const { ai } = await getSettings()
  const profile = ai.enabled ? ai.profiles.find((p) => p.id === ai.activeProfileId) : undefined
  if (!profile) {
    throw new Error(tMain('main.errNoActiveProfile'))
  }
  if (profile.kind === 'chatgpt-plan') {
    // No key and no address: the provider takes the profile's OAuth session.
    return createProvider(profile.kind, {
      apiKey: '',
      baseUrl: '',
      model: profile.model,
      effort: ai.effort,
      profileId: profile.id
    })
  }
  const key = (await getKey(profile.id)) ?? ''
  if (profile.kind === 'anthropic' && !key) {
    throw new Error(tMain('main.errNoKey', { name: profile.name }))
  }
  return createProvider(profile.kind, {
    apiKey: key,
    baseUrl: profile.baseUrl,
    model: profile.model,
    effort: ai.effort
  })
}

/**
 * Provider for an unsaved draft — the profile editor's "Test" and "Load models".
 *
 * The draft carries the endpoint to call *and* the id of the profile whose
 * stored key may be reused, and both come from the renderer. They have to be
 * checked against each other: otherwise a draft could name any saved profile
 * together with any address, and main would send that profile's key there as a
 * bearer token — the one way a key can leave the machine for somewhere the
 * user never configured. So a stored key is reused only for the endpoint it
 * was saved for; a changed address has to be tested with a key typed in.
 */
async function draftProvider(draft: AiProfileDraft): Promise<AiProvider> {
  if (draft.kind === 'chatgpt-plan') {
    // The session belongs to the profile and only ever talks to OpenAI's
    // fixed endpoints, so there is no address in the draft to check. A key
    // typed into the form for another kind is never used here.
    if (!isSafeProfileId(draft.profileId)) throw new Error(tMain('main.errChatgptNotSignedIn'))
    return createProvider('chatgpt-plan', {
      apiKey: '',
      baseUrl: '',
      model: draft.model,
      profileId: draft.profileId
    })
  }
  let key = draft.apiKey ?? ''
  if (!key && draft.profileId) {
    const { ai } = await getSettings()
    const saved = ai.profiles.find((p) => p.id === draft.profileId)
    // No saved key — nothing to protect, and the draft may well be a local
    // model that needs none: let the request go as it always did.
    if (saved && (await hasKey(saved.id))) {
      if (!sameKeyEndpoint(saved, draft)) throw new Error(tMain('main.errKeyForNewUrl'))
      key = (await getKey(saved.id)) ?? ''
    }
  }
  return createProvider(draft.kind, {
    apiKey: key,
    baseUrl: draft.baseUrl,
    model: draft.model
  })
}

// Time limit for a single model request: a hung server must not leave the UI
// in a processing state forever. The margin is generous — local models
// generate slowly; the user can always cancel earlier by hand.
const REQUEST_TIMEOUT_MS = 600_000

/** Reply budget of one whole-reply request (lists of facts with quotes). */
const COMPLETE_MAX_TOKENS = 16384

// Active requests (for user-initiated cancellation).
const controllers = new Map<string, AbortController>()

/** The assistant was turned off: whatever it was doing ends. */
export function abortAiRequests(): void {
  for (const c of controllers.values()) c.abort()
}

export function registerAiIpc(): void {
  /** Run a request with requestId-based cancellation and a timeout. */
  const withAbort = async <T>(
    requestId: string,
    run: (signal: AbortSignal) => Promise<T>
  ): Promise<T> => {
    const controller = new AbortController()
    controllers.set(requestId, controller)
    try {
      return await run(
        AbortSignal.any([controller.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])
      )
    } finally {
      controllers.delete(requestId)
    }
  }

  ipcMain.handle(IpcChannels.aiChatgptStatus, (_e, profileId: string): Promise<ChatGptStatus> =>
    chatGptSessions().status(profileId)
  )

  ipcMain.handle(IpcChannels.aiChatgptSignIn, async (_e, profileId: string) => {
    try {
      return await chatGptSessions().signIn(profileId)
    } catch (error) {
      // Only a localized description crosses to the renderer — never a code,
      // token or callback URL.
      throw new Error(describeAuthError(error))
    }
  })

  ipcMain.handle(IpcChannels.aiChatgptCancelSignIn, (): void => chatGptSessions().cancelSignIn())

  ipcMain.handle(
    IpcChannels.aiChatgptSignOut,
    (_e, profileId: string): Promise<ChatGptSignOutResult> => chatGptSessions().signOut(profileId)
  )

  ipcMain.handle(IpcChannels.aiStorageAvailable, (): boolean => isKeyStorageAvailable())

  ipcMain.handle(IpcChannels.aiKeyStatus, (_e, profileId: string): Promise<boolean> =>
    hasKey(profileId)
  )

  ipcMain.handle(IpcChannels.aiSetKey, (_e, profileId: string, key: string): Promise<void> =>
    withSettingsLock(() => setKey(profileId, key))
  )

  ipcMain.handle(IpcChannels.aiDeleteKey, (_e, profileId: string): Promise<void> =>
    withSettingsLock(() => deleteKey(profileId))
  )

  ipcMain.handle(
    IpcChannels.aiTest,
    async (_e, draft: AiProfileDraft): Promise<AiTestResult> =>
      (await draftProvider(draft)).testConnection()
  )

  ipcMain.handle(
    IpcChannels.aiListModels,
    async (_e, draft: AiProfileDraft): Promise<AiModelInfo[]> =>
      (await draftProvider(draft)).listModels()
  )

  ipcMain.handle(
    IpcChannels.aiChat,
    async (event, requestId: string, messages: AiChatMessage[]): Promise<string> => {
      const controller = new AbortController()
      controllers.set(requestId, controller)
      try {
        // Resolving the profile is inside the try as well: otherwise a missing
        // profile or key would reject without an 'error' event and the panel
        // would stay in the streaming state forever.
        const provider = await activeProvider()
        const full = await provider.chat(messages, {
          signal: controller.signal,
          onDelta: (text) =>
            event.sender.send(IpcChannels.aiStream, { type: 'delta', requestId, text }),
          onThinking: () =>
            event.sender.send(IpcChannels.aiStream, { type: 'thinking', requestId })
        })
        event.sender.send(IpcChannels.aiStream, { type: 'done', requestId })
        return full
      } catch (err) {
        // User cancellation is not an error: the partial reply is kept.
        if (controller.signal.aborted) {
          event.sender.send(IpcChannels.aiStream, { type: 'done', requestId })
          return ''
        }
        const message = err instanceof Error ? err.message : String(err)
        event.sender.send(IpcChannels.aiStream, { type: 'error', requestId, error: message })
        throw new Error(message)
      } finally {
        controllers.delete(requestId)
      }
    }
  )

  ipcMain.handle(IpcChannels.aiAbort, (_e, requestId: string): void => {
    controllers.get(requestId)?.abort()
  })

  ipcMain.handle(
    IpcChannels.aiImprove,
    async (_e, requestId: string, text: string, instruction: string): Promise<string> => {
      const provider = await activeProvider()
      return withAbort(requestId, (signal) => provider.improveText(text, instruction, { signal }))
    }
  )

  ipcMain.handle(
    IpcChannels.aiComplete,
    async (event, requestId: string, messages: AiChatMessage[]): Promise<string> => {
      const provider = await activeProvider()
      const { ai } = await getSettings()
      const reasoning = READING_REASONING[ai.effort]
      // Signs of life, as the first of each kind: a long silence looks like a hang.
      let last = ''
      const sign = (type: 'thinking' | 'delta'): void => {
        if (type === last || event.sender.isDestroyed()) return
        last = type
        event.sender.send(IpcChannels.aiStream, { type, requestId, text: '' })
      }
      const signs = { onThinking: () => sign('thinking'), onDelta: () => sign('delta') }
      return withAbort(requestId, async (signal) => {
        try {
          return await provider.chat(messages, { signal, reasoning, maxTokens: COMPLETE_MAX_TOKENS, ...signs })
        } catch (error) {
          // The reasoning ate the whole budget: once more with twice as much.
          if (!(error instanceof EmptyReplyError)) throw error
          return provider.chat(messages, { signal, reasoning, maxTokens: COMPLETE_MAX_TOKENS * 2, ...signs })
        }
      })
    }
  )

  ipcMain.handle(
    IpcChannels.aiGrammar,
    async (event, requestId: string, text: string): Promise<GrammarEdit[]> => {
      const provider = await activeProvider()
      // Progress for the editor's indicator: fragments done, and whether the
      // model is still reasoning. Thinking deltas arrive by the hundred, so
      // only a change of state is sent.
      let progress: AiGrammarProgress = { requestId, done: 0, total: 1, thinking: false }
      const send = (next: Partial<AiGrammarProgress>): void => {
        const merged = { ...progress, ...next }
        if (
          merged.done === progress.done &&
          merged.total === progress.total &&
          merged.thinking === progress.thinking
        ) {
          return
        }
        progress = merged
        if (!event.sender.isDestroyed()) event.sender.send(IpcChannels.aiGrammarProgress, progress)
      }
      return withAbort(requestId, (signal) =>
        provider.checkGrammar(text, {
          signal,
          onThinking: () => send({ thinking: true }),
          onDelta: () => send({ thinking: false }),
          onProgress: ({ done, total }) => send({ done, total })
        })
      )
    }
  )
}
