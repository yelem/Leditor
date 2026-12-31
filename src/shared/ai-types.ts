/**
 * AI layer types.
 *
 * Three provider kinds behind a single interface:
 *  - 'anthropic'    — Claude via the official @anthropic-ai/sdk;
 *  - 'openai'       — any OpenAI-compatible endpoint (LM Studio, Ollama,
 *                     OpenAI, DeepSeek, Gemini-OpenAI, etc.) by baseUrl;
 *  - 'chatgpt-plan' — the user's ChatGPT plan through Sign in with ChatGPT
 *                     (OAuth in main, fixed OpenAI endpoints, no key, no URL).
 *
 * Profiles are stored in global settings (without keys). Keys and OAuth tokens
 * live separately, encrypted via Electron safeStorage, and never reach the
 * renderer.
 */

export type AiProviderKind = 'anthropic' | 'openai' | 'chatgpt-plan'

export const AI_PROVIDER_KINDS: AiProviderKind[] = ['anthropic', 'openai', 'chatgpt-plan']

/**
 * How hard the model works on a request — the user's trade of speed (and plan
 * or token spend) for care. Mapped per provider to its reasoning-effort knob.
 */
export type AiEffort = 'fast' | 'balanced' | 'thorough'

export const AI_EFFORTS: AiEffort[] = ['fast', 'balanced', 'thorough']

/** Saved connection profile (without the key). */
export interface AiProfile {
  id: string
  name: string
  kind: AiProviderKind
  /** OpenAI-compatible API base (for kind='openai'). Ignored for anthropic. */
  baseUrl: string
  /** Model identifier. */
  model: string
}

/** The set of profiles and the active one. */
export interface AiSettings {
  /** Off: no trace of the assistant in the interface, and no request leaves the app. */
  enabled: boolean
  activeProfileId: string | null
  profiles: AiProfile[]
  /** Effort for chat, rewriting and proofreading (all profiles). */
  effort: AiEffort
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  enabled: true,
  activeProfileId: null,
  profiles: [],
  effort: 'balanced'
}

/** Message role in the conversation. */
export type AiRole = 'system' | 'user' | 'assistant'

export interface AiChatMessage {
  role: AiRole
  content: string
}

/** What came of an action the assistant offered (see chat-actions.ts). */
export interface ChatActionResult {
  /** Suggested edits shown in the text, and those whose place was not found. */
  added?: number
  missed?: number
  /** Those not shown because they rewrite the text instead of correcting it (small-edit.ts). */
  left?: number
  /** The story card made or added to. */
  cardId?: string
}

/** A message of the chat as it is kept: only role and content go to the model. */
export interface ChatMessage extends AiChatMessage {
  /** The chapter that was open when it was asked. */
  docId?: string
  /** Results by the number of the action in the reply. */
  done?: Record<number, ChatActionResult>
}

/** One grammar/style edit (rendered as a reviewable tracked suggestion). */
export interface GrammarEdit {
  original: string
  suggestion: string
  reason: string
  /** The part of the checked text it was found in: the same words may stand elsewhere too. */
  within?: [number, number]
}

/** Progress of a grammar check (main → renderer). */
export interface AiGrammarProgress {
  requestId: string
  /** Fragments checked so far. */
  done: number
  /** Fragments in all (a long selection is split). */
  total: number
  /** The model is reasoning before it answers. */
  thinking: boolean
}

/** Result of testing the provider connection. */
export interface AiTestResult {
  ok: boolean
  /** Short model reply on success. */
  reply?: string
  /** Error message on failure. */
  error?: string
}

/** Chat streaming event (main → renderer). */
export type AiStreamEvent =
  | { type: 'delta'; requestId: string; text: string }
  /**
   * A reasoning model is deliberating: it streams reasoning tokens and no
   * answer yet. Only a sign of life — the reasoning text itself is not sent.
   */
  | { type: 'thinking'; requestId: string }
  | { type: 'done'; requestId: string }
  | { type: 'error'; requestId: string; error: string }

/** API model as reported by the provider (for list selection). */
export interface AiModelInfo {
  id: string
  /** Human-readable name, when the provider gives one. */
  label?: string
}

/**
 * Connection state of a ChatGPT-plan profile, safe for the renderer: no
 * tokens, codes or ids beyond what the user sees in ChatGPT itself.
 */
export interface ChatGptStatus {
  /** Encrypted storage works; without it nothing can be saved. */
  storageAvailable: boolean
  /** Tokens are stored for this profile. */
  signedIn: boolean
  /** The account email from the verified ID token. */
  email?: string
  /** The grant includes ChatGPT plan usage (chatgpt.tokens.use.direct). */
  planEnabled: boolean
  /** The session cannot be renewed: the user has to sign in again. */
  needsSignIn: boolean
  /** An app registration exists for this profile (reused on next sign-in). */
  registered: boolean
}

/** Result of signing out of a ChatGPT-plan profile. */
export interface ChatGptSignOutResult {
  /** OpenAI confirmed the session was revoked. */
  revoked: boolean
}

/** Profile draft for testing/listing models before the key is saved. */
export interface AiProfileDraft {
  kind: AiProviderKind
  baseUrl: string
  model: string
  /** Key passed directly (if entered in the form). */
  apiKey?: string
  /** If no key entered — use the stored key of this profile. */
  profileId?: string
}
