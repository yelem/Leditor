/**
 * Provider-independent part of the AI layer: the AiProvider interface, the
 * shared base class and the proofreading pipeline built on top of chat().
 *
 * Kept apart from ai-provider.ts so a provider in its own module (the ChatGPT
 * plan one) can extend BaseProvider without an import cycle through
 * createProvider.
 */

import {
  type AiChatMessage,
  type AiEffort,
  type AiModelInfo,
  type AiTestResult,
  type GrammarEdit
} from '@shared/ai-types'
import { isRealEdit } from '@shared/grammar-filter'
import { isSmallEdit } from '@shared/small-edit'

/**
 * Reasoning depth asked of the model for one request, provider-neutral.
 * 'high' means "the provider's normal depth"; OpenAI-shaped APIs send nothing
 * for it, Claude sends it explicitly (Opus 5.5 would otherwise use medium).
 */
export type ReasoningLevel = 'low' | 'medium' | 'high' | 'xhigh'

export interface ChatOptions {
  signal?: AbortSignal
  onDelta?: (text: string) => void
  /**
   * The model is emitting reasoning tokens and no answer yet. Called as a
   * heartbeat only — the reasoning text is deliberately not passed on.
   */
  onThinking?: () => void
  /** Reply budget, where the provider accepts one (the ChatGPT plan does not). */
  maxTokens?: number
  /**
   * How hard the model should think. Unset — the provider's default. Low is
   * what proofreading used to get as "minimal reasoning": a reasoning model
   * left at its default spends minutes on a paragraph (measured: 64 s against
   * 2.5 s).
   */
  reasoning?: ReasoningLevel
}

/** Progress of a multi-chunk proofreading request. */
export interface GrammarProgress {
  done: number
  total: number
}

export interface GrammarOptions extends ChatOptions {
  onProgress?: (progress: GrammarProgress) => void
}

export interface AiProvider {
  chat: (messages: AiChatMessage[], opts?: ChatOptions) => Promise<string>
  improveText: (text: string, instruction: string, opts?: ChatOptions) => Promise<string>
  checkGrammar: (text: string, opts?: GrammarOptions) => Promise<GrammarEdit[]>
  testConnection: () => Promise<AiTestResult>
  listModels: () => Promise<AiModelInfo[]>
}

/**
 * The model streamed reasoning until it hit the token limit and never got to
 * the answer. Typed so a caller can retry with a larger budget.
 */
export class EmptyReplyError extends Error {}

/** Reasoning for chat and rewriting at each user-facing effort. */
export const CHAT_REASONING: Record<AiEffort, ReasoningLevel> = {
  fast: 'low',
  balanced: 'high',
  thorough: 'xhigh'
}

/**
 * Reasoning for proofreading. One notch lower than chat: spotting a typo
 * needs less deliberation than writing, and a long chapter is many requests.
 */
export const GRAMMAR_REASONING: Record<AiEffort, ReasoningLevel> = {
  fast: 'low',
  balanced: 'medium',
  thorough: 'high'
}

/**
 * Reasoning for collecting facts from chapters: copying out what is written
 * needs little of it, a book is dozens of requests, and every quote is checked
 * by the program anyway. At the depth of the chat one request took minutes.
 */
export const READING_REASONING: Record<AiEffort, ReasoningLevel> = {
  fast: 'low',
  balanced: 'low',
  thorough: 'medium'
}

/** Strip noise around JSON: reasoning-model think blocks and ``` fences. */
function stripNoise(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<\|[^|]*\|>/g, '')
    .replace(/```[a-zA-Z]*\n?/g, '')
    .replace(/```/g, '')
}

/**
 * Find ALL balanced JSON arrays in the text, correctly skipping brackets
 * inside string literals. All candidates must be tried because reasoning
 * models emit brackets in their deliberations before the real array.
 */
function extractJsonArrays(text: string): string[] {
  const out: string[] = []
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '[') continue
    let depth = 0
    let inStr = false
    let esc = false
    for (let j = i; j < text.length; j++) {
      const ch = text[j]
      if (inStr) {
        if (esc) esc = false
        else if (ch === '\\') esc = true
        else if (ch === '"') inStr = false
        continue
      }
      if (ch === '"') inStr = true
      else if (ch === '[') depth++
      else if (ch === ']') {
        depth--
        if (depth === 0) {
          out.push(text.slice(i, j + 1))
          break
        }
      }
    }
  }
  return out
}

function tryParse(s: string): unknown {
  try {
    return JSON.parse(s)
  } catch {
    return undefined
  }
}

/** Every balanced JSON array in the reply, parsed (tolerating trailing commas). */
function parsedArrays(raw: string): unknown[] {
  return extractJsonArrays(stripNoise(raw))
    .map((c) => tryParse(c) ?? tryParse(c.replace(/,\s*([\]}])/g, '$1')))
    .filter((v) => Array.isArray(v))
}

/** Well-formed edit objects — shape only, no judgement of the content. */
function shapeEdits(parsed: unknown): GrammarEdit[] {
  if (!Array.isArray(parsed)) return []
  return parsed
    .filter(
      (e): e is GrammarEdit =>
        typeof e === 'object' &&
        e !== null &&
        typeof (e as GrammarEdit).original === 'string' &&
        typeof (e as GrammarEdit).suggestion === 'string'
    )
    .map((e) => ({
      original: e.original,
      suggestion: e.suggestion,
      reason: typeof e.reason === 'string' ? e.reason : ''
    }))
}

/**
 * Extract the JSON array of edits from the model reply (tolerant of
 * surrounding text), keeping only edits that change something. The array is
 * chosen by its well-formed objects, before filtering: a reply whose real
 * array is all "no error here" entries must yield nothing, not fall back to
 * some other bracketed text.
 */
export function parseGrammar(raw: string): GrammarEdit[] {
  let best: GrammarEdit[] = []
  for (const parsed of parsedArrays(raw)) {
    const edits = shapeEdits(parsed)
    if (edits.length > best.length) best = edits
  }
  return best.filter((e) => isRealEdit(e) && isSmallEdit(e))
}

/** Ids the verifier confirmed: the largest array of integers in the reply. */
export function parseConfirmedIds(raw: string): Set<number> | null {
  let best: number[] | null = null
  for (const parsed of parsedArrays(raw)) {
    const arr = parsed as unknown[]
    if (!arr.every((v) => Number.isInteger(v))) continue
    if (best === null || arr.length > best.length) best = arr as number[]
  }
  return best === null ? null : new Set(best)
}

/**
 * Max characters of text in one proofreading request. The reply's token budget
 * has to cover the model's reasoning as well as the JSON of edits, and a
 * reasoning model spends the more of it the longer the fragment is — a whole
 * chapter in one request runs out of budget mid-reasoning and returns nothing.
 * Models also proofread a long fragment noticeably less carefully, which is
 * why the thorough level uses smaller pieces.
 */
const GRAMMAR_CHUNK_CHARS: Record<AiEffort, number> = {
  fast: 4000,
  balanced: 4000,
  thorough: 2500
}

/**
 * Reply budget for one proofreading request. A chunk of the size above needs
 * some 1500 tokens for a reasoning model, but the length of the reasoning
 * varies a lot between runs on the same text, so the budget is generous — and
 * a chunk that overruns it anyway is retried once with twice as much.
 */
const GRAMMAR_MAX_TOKENS = 8192

/** How many proofreading chunks are in flight at once. */
const GRAMMAR_CONCURRENCY = 3

/**
 * Split the text into chunks of at most `limit` characters, preferring
 * paragraph breaks, then sentence ends, and only then a hard cut. Chunks are
 * verbatim slices: the model must quote fragments character for character for
 * the edits to be matched back to the document.
 */
export function splitForGrammar(text: string, limit: number): string[] {
  if (text.length <= limit) return [text]

  // Pieces small enough to be packed; anything still too long is cut harder.
  const split = (parts: string[], separator: RegExp): string[] =>
    parts.flatMap((part) =>
      part.length <= limit ? [part] : part.split(separator).filter((p) => p.length > 0)
    )
  let pieces = split([text], /(?<=\n)/)
  pieces = split(pieces, /(?<=[.!?…][»"')\]]?\s)/)
  pieces = pieces.flatMap((part) => {
    if (part.length <= limit) return [part]
    const out: string[] = []
    for (let i = 0; i < part.length; i += limit) out.push(part.slice(i, i + limit))
    return out
  })

  // Greedily pack the pieces back up to the limit.
  const chunks: string[] = []
  let current = ''
  for (const piece of pieces) {
    if (current && current.length + piece.length > limit) {
      chunks.push(current)
      current = ''
    }
    current += piece
  }
  if (current) chunks.push(current)
  return chunks.filter((c) => c.trim().length > 0)
}

/** Model list and connection test: a hung server must not freeze the dialog. */
export const LIST_TIMEOUT_MS = 30_000
export const TEST_TIMEOUT_MS = 120_000

const PROOFREAD_SYSTEM =
  'Do not think out loud and do not write introductions — output a JSON array right away. ' +
  'You are a proofreader. Detect the language of the text and fix only OBVIOUS errors in that language: ' +
  'spelling, punctuation, grammar, agreement, typos. ' +
  'Do NOT touch style or authorial phrasing: no rewrites for elegance, no synonyms, ' +
  'no word-order changes, no acceptable-punctuation changes. When in doubt — skip. ' +
  'List ONLY fragments that contain an error. Never list a fragment to say it is correct, ' +
  'and never return an object whose suggestion is the same as the original. ' +
  'For each real error return an object ' +
  '{"original":"<exact fragment as in the text>","suggestion":"<corrected fragment>","reason":"<brief, in the language of the text>"}. ' +
  'Copy the original field from the text character for character. ' +
  'Respond with ONLY a JSON array of such objects, no explanations, no Markdown, no ``` . ' +
  'If there are no obvious errors, return []. ' +
  'Example: [{"original":"teh word","suggestion":"the word","reason":"typo"},' +
  '{"original":"some one","suggestion":"someone","reason":"missing joining"}]'

const VERIFY_SYSTEM =
  'You review a proofreader’s proposed corrections. For each numbered candidate decide whether the ' +
  'original fragment, read in the context of the text, contains a real, objective error of spelling, ' +
  'punctuation, grammar or agreement, AND the suggestion fixes it without changing the meaning or the ' +
  'author’s style. Reject stylistic preferences, acceptable variants, and candidates where the original ' +
  'is already correct. Respond with ONLY a JSON array of the ids you confirm, e.g. [0,2]. ' +
  'If none are real errors, return [].'

export abstract class BaseProvider implements AiProvider {
  /** The user's effort setting; picks reasoning depth per task. */
  effort: AiEffort = 'balanced'

  abstract chat(messages: AiChatMessage[], opts?: ChatOptions): Promise<string>
  abstract listModels(): Promise<AiModelInfo[]>

  async improveText(text: string, instruction: string, opts?: ChatOptions): Promise<string> {
    const messages: AiChatMessage[] = [
      {
        role: 'system',
        content:
          'You are an attentive literary editor. Rewrite the provided text according to the user’s instruction, preserving the author’s meaning and the language of the text. Return ONLY the reworked text, without comments, explanations or surrounding quotes.'
      },
      { role: 'user', content: `Instruction: ${instruction}\n\nText:\n${text}` }
    ]
    const result = await this.chat(messages, {
      reasoning: CHAT_REASONING[this.effort],
      ...opts,
      maxTokens: opts?.maxTokens ?? 8192
    })
    return result.trim()
  }

  async checkGrammar(text: string, opts?: GrammarOptions): Promise<GrammarEdit[]> {
    // A long fragment is proofread in several requests, a few at a time; the
    // edits of all of them are merged in text order. Duplicates are not
    // filtered out: a repeated typo is a separate edit, and the caller matches
    // each one to its own occurrence.
    const { onProgress, ...chatOpts } = opts ?? {}
    const budget = chatOpts.maxTokens ?? GRAMMAR_MAX_TOKENS
    const tuned: ChatOptions = { reasoning: GRAMMAR_REASONING[this.effort], ...chatOpts }
    const chunks = splitForGrammar(text, GRAMMAR_CHUNK_CHARS[this.effort])
    const starts: number[] = []
    for (const [i, chunk] of chunks.entries()) {
      starts.push(text.indexOf(chunk, i > 0 ? starts[i - 1] + chunks[i - 1].length : 0))
    }
    const results: GrammarEdit[][] = new Array(chunks.length)
    let done = 0
    let next = 0
    let failure: unknown = null
    onProgress?.({ done, total: chunks.length })

    const checkOne = async (chunk: string): Promise<GrammarEdit[]> => {
      let edits: GrammarEdit[]
      try {
        edits = await this.checkGrammarChunk(chunk, tuned, budget)
      } catch (error) {
        // The reasoning ran away and ate the budget — one more try with twice
        // as much before giving up on the whole check.
        if (!(error instanceof EmptyReplyError)) throw error
        edits = await this.checkGrammarChunk(chunk, tuned, budget * 2)
      }
      if (this.effort === 'thorough' && edits.length > 0) {
        edits = await this.verifyEdits(chunk, edits, tuned, budget)
      }
      return edits
    }
    const worker = async (): Promise<void> => {
      while (failure === null && next < chunks.length) {
        const index = next++
        try {
          const start = starts[index]
          const within: [number, number] = [start, start + chunks[index].length]
          results[index] = (await checkOne(chunks[index])).map((e) => ({ ...e, within }))
        } catch (error) {
          failure ??= error
          return
        }
        onProgress?.({ done: ++done, total: chunks.length })
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(GRAMMAR_CONCURRENCY, chunks.length) }, worker)
    )
    if (failure !== null) throw failure
    return results.flat()
  }

  /** One proofreading request over a fragment that fits the token budget. */
  private async checkGrammarChunk(
    text: string,
    opts: ChatOptions,
    maxTokens: number
  ): Promise<GrammarEdit[]> {
    const messages: AiChatMessage[] = [
      { role: 'system', content: PROOFREAD_SYSTEM },
      { role: 'user', content: `Check the text and return a JSON array of edits:\n\n${text}` }
    ]
    const raw = await this.chat(messages, { ...opts, maxTokens })
    return parseGrammar(raw)
  }

  /**
   * Thorough level: a second request judges the first one's edits against
   * the text and only confirmed ones are kept. A verifier reply that cannot
   * be read keeps every edit — losing real corrections is worse than showing
   * one doubtful edit the author can reject. A cancelled request still throws.
   */
  private async verifyEdits(
    text: string,
    edits: GrammarEdit[],
    opts: ChatOptions,
    maxTokens: number
  ): Promise<GrammarEdit[]> {
    const candidates = edits.map((e, id) => ({
      id,
      original: e.original,
      suggestion: e.suggestion,
      reason: e.reason
    }))
    const messages: AiChatMessage[] = [
      { role: 'system', content: VERIFY_SYSTEM },
      {
        role: 'user',
        content: `Text:\n${text}\n\nCandidates:\n${JSON.stringify(candidates)}`
      }
    ]
    let raw: string
    try {
      raw = await this.chat(messages, { ...opts, maxTokens })
    } catch (error) {
      if (opts.signal?.aborted || !(error instanceof EmptyReplyError)) throw error
      return edits
    }
    const confirmed = parseConfirmedIds(raw)
    if (confirmed === null) return edits
    return edits.filter((_, id) => confirmed.has(id))
  }

  async testConnection(): Promise<AiTestResult> {
    try {
      // The budget leaves room for a reasoning model to think first: a tiny one
      // made a healthy connection fail with an empty reply.
      const reply = await this.chat([{ role: 'user', content: 'Reply with a single word: hello.' }], {
        maxTokens: 2048,
        reasoning: 'low',
        signal: AbortSignal.timeout(TEST_TIMEOUT_MS)
      })
      return { ok: true, reply: reply.trim().slice(0, 200) }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
}
