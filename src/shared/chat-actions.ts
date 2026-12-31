/**
 * What the assistant can do from the chat besides answering: suggest edits in
 * the open chapter, have it proofread, prepare a story card, export a chapter.
 *
 * The model asks for it with a fenced block of JSON in its reply. Plain text on
 * purpose, not the function calling of one provider: it works the same with
 * every profile, a local model included. The chat shows a card in the block's
 * place, and nothing in the book changes without the author: edits wait for a
 * decision in the text, a card and a file are made with a button.
 */

import type { GrammarEdit } from './ai-types'
import { type CardKind, type StoryCard, CARD_KINDS, MAX_FIELD_CHARS, MAX_NAME_CHARS, foldText } from './card-types'
import type { ExportFormat } from './export-types'
import { sameFragment } from './grammar-filter'
import type { FieldName } from './story-extract'

export type ChatAction =
  /** `spaces`: the extra spaces too, which the program finds itself. */
  | { do: 'edit'; edits: GrammarEdit[]; spaces?: true }
  | { do: 'proofread' }
  | { do: 'card'; kind: CardKind; name: string; aliases: string[]; fields: Record<string, string> }
  | { do: 'export'; format: ExportFormat | null; chapter: string }
  /** A block that cannot be read: said so, not hidden. */
  | { do: 'broken' }

const MAX_EDITS = 300
const MAX_EDIT_CHARS = 10000

// --- For the model ---

/** What the model is told of it; only what is possible now is offered. */
export function actionsPart(options: {
  /** The open chapter; null when a canvas is open. */
  chapter: string | null
  /** Its text is attached: without it there is nothing to quote. */
  hasText: boolean
  fields: Record<CardKind, FieldName[]>
}): string {
  const { chapter, hasText, fields } = options
  const actions: string[] = []
  if (chapter) {
    actions.push(
      '- Take out the extra spaces of the current chapter: double ones, at the end of a paragraph, before a comma. The app finds all of them itself, so do not look for them, count them or list them: {"do":"spaces"}',
      '- Check the whole current chapter for spelling, punctuation and grammar mistakes. The app does it itself, carefully, part by part, so do not look for the mistakes yourself: {"do":"proofread"}'
    )
    if (hasText) {
      actions.push(
        '- Suggest corrections in the text of the current chapter (mistakes and clumsy phrases in one passage, a name to be changed): {"do":"edit","edits":[{"original":"…","suggestion":"…","reason":"…"}]}\n' +
          '  "original" is copied from the chapter letter for letter, from inside one paragraph, and is long enough to be found only once; "suggestion" is what replaces it, plain text without markup or line breaks; "reason" is a few words. ' +
          'Take the shortest fragments that need changing, and do not let them overlap. Only the current chapter can be changed: for another one ask the user to open it.'
      )
    }
  }
  const kinds = CARD_KINDS.map((k) => `${k} (${fields[k].map((f) => `"${f.id}": ${f.label}`).join(', ')})`).join('; ')
  actions.push(
    '- Prepare a story card, or add to an existing one: {"do":"card","kind":"character","name":"…","aliases":["…"],"fields":{"role":"…"}}\n' +
      `  Kinds and their fields: ${kinds}. Fill in only what is known from the text or from the user, briefly, and leave the other fields out. Several cards take several blocks.`,
    '- Export a chapter to a file: {"do":"export","format":"docx"}\n' +
      '  "format" is docx (Word), epub or fb2; leave it out if the user has not named one. For a chapter other than the current one add "chapter" with its title. The user picks the format and the folder in the card that appears, so invite them to choose there; you do not see the folder.'
  )
  return (
    '[What you can do in the app]\n' +
    'You are first of all a person to talk to. A question, a request for an opinion, ideas or a retelling is answered in words, and the reply ends there, whatever mistakes or weak places you have noticed. ' +
    'It is different only when the user gives a direct order to do one of these:\n' +
    actions.join('\n') +
    '\nThen write one short sentence about what you have prepared and end the reply with a block like this, with one JSON object in it, fences included:\n' +
    '```leditor\n{"do":"…"}\n```\n' +
    'The user sees a card with buttons in place of the block: never mention the block or JSON. In JSON strings write quotation marks as \\" and line breaks as \\n. ' +
    'Everything you write, the texts inside the block too, is in the language of the user or of the book, not of these instructions. ' +
    'Do not say that something is done: suggested edits wait for the user to accept them, and a card or a file is made when the user presses the button. ' +
    // A small model that has read of blocks ends every reply with one: it is
    // given one that does nothing.
    'After a reply that is not to such an order leave the block out, or write {"do":"none"} in it.'
  )
}

// --- Reading a reply ---

const rec = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** Line breaks inside strings and commas before a bracket: not JSON, but common. */
function repair(json: string): string {
  let out = ''
  let inString = false
  for (let i = 0; i < json.length; i++) {
    const c = json[i]
    if (!inString) {
      if (c === ',' && /^\s*[}\]]/.test(json.slice(i + 1, i + 50))) continue
      if (c === '"') inString = true
      out += c
    } else if (c === '\\') {
      out += c + (json[++i] ?? '')
    } else {
      if (c === '"') inString = false
      out += c === '\n' ? '\\n' : c === '\r' ? '' : c === '\t' ? '\\t' : c
    }
  }
  return out
}

function readJson(text: string): unknown {
  // A bracket too many at the end is common as well.
  const fixed = repair(text).trim()
  for (const json of [text, fixed, fixed.slice(0, -1)]) {
    try {
      return JSON.parse(json)
    } catch {
      /* the next way */
    }
  }
  return undefined
}

function readEdits(raw: unknown): GrammarEdit[] {
  const edits: GrammarEdit[] = []
  for (const item of (Array.isArray(raw) ? raw : []).slice(0, MAX_EDITS)) {
    const r = rec(item)
    if (!r || typeof r.original !== 'string' || typeof r.suggestion !== 'string') continue
    const { original } = r
    if (!original.trim() || original.length > MAX_EDIT_CHARS || r.suggestion.length > MAX_EDIT_CHARS) continue
    // An edit stays inside its paragraph.
    const suggestion = r.suggestion.replace(/\s*\n\s*/g, ' ')
    if (sameFragment(original, suggestion)) continue
    edits.push({ original, suggestion, reason: str(r.reason, 500) })
  }
  return edits
}

/** Is there an edit that only takes spaces out? */
const onlySpaces = (raw: unknown): boolean =>
  (Array.isArray(raw) ? raw : []).some((item) => {
    const { original: a, suggestion: b } = rec(item) ?? {}
    return typeof a === 'string' && typeof b === 'string' && a.length > b.length && a.replace(/\s/g, '') === b.replace(/\s/g, '')
  })

/** One action; null when it asks for nothing. */
function readAction(raw: unknown): ChatAction | null {
  const r = rec(raw)
  if (r?.do === 'proofread') return { do: 'proofread' }
  if (r?.do === 'spaces') return { do: 'edit', edits: [], spaces: true }
  if (r?.do === 'edit') {
    const edits = readEdits(r.edits)
    // Spaces at the end of a fragment are lost on the way: they are found anew.
    if (onlySpaces(r.edits)) return { do: 'edit', edits, spaces: true }
    return edits.length > 0 ? { do: 'edit', edits } : null
  }
  if (r?.do === 'card') {
    const name = str(r.name, MAX_NAME_CHARS)
    if (!name) return null
    const fields: Record<string, string> = {}
    for (const [key, value] of Object.entries(rec(r.fields) ?? {})) {
      const text = Array.isArray(value) ? value.map((v) => str(v, MAX_FIELD_CHARS)).filter(Boolean).join('\n') : value
      if (str(text, MAX_FIELD_CHARS)) fields[key] = str(text, MAX_FIELD_CHARS)
    }
    const aliases = (Array.isArray(r.aliases) ? r.aliases : []).map((a) => str(a, MAX_NAME_CHARS)).filter(Boolean)
    const kind = CARD_KINDS.find((k) => k === r.kind) ?? 'character'
    return { do: 'card', kind, name, aliases: aliases.slice(0, 20), fields }
  }
  if (r?.do === 'export') {
    const format = (['docx', 'epub', 'fb2'] as const).find((f) => f === str(r.format, 10).toLowerCase())
    return { do: 'export', format: format ?? null, chapter: str(r.chapter, 500) }
  }
  // Nothing to do, or the example as it was given.
  const asked = str(r?.do, 50)
  return /\w/.test(asked) && asked !== 'none' ? { do: 'broken' } : null
}

function readBlock(body: string): ChatAction[] {
  const value = readJson(body)
  if (value !== undefined) {
    return (Array.isArray(value) ? value : [value]).map(readAction).filter((a): a is ChatAction => a !== null)
  }
  // Cut short, or a quotation mark somewhere was left bare: the edits that can
  // be read are still good.
  const edits = readEdits((body.match(/\{[^{}]*"original"[^{}]*\}/g) ?? []).map(readJson))
  return [edits.length > 0 ? { do: 'edit', edits } : { do: 'broken' }]
}

const isAction = (body: string): boolean => {
  const value = readJson(body)
  const first = rec(Array.isArray(value) ? value[0] : value)
  return ['edit', 'spaces', 'proofread', 'card', 'export'].includes(first?.do as string)
}

/** The first line of an action written without its fence. */
const BARE = /^\s*\{\s*"do"\s*:/

export interface SplitReply {
  /** The reply without its blocks. */
  text: string
  actions: ChatAction[]
  /** A block is being written right now. */
  writing: boolean
}

/** Take a reply apart; `ended` — nothing more will come. */
export function splitReply(content: string, ended: boolean): SplitReply {
  if (!/`|~~~|^\s*\{/m.test(content)) return { text: content, actions: [], writing: false }
  const text: string[] = []
  const actions: ChatAction[] = []
  let block: { ours: boolean; bare?: boolean; lines: string[] } | null = null
  const lines = content.split('\n')
  lines.forEach((line, i) => {
    if (!block) {
      const fence = /^\s*(?:`{3,}|~{3,})\s*(\w*)/.exec(line)
      if (fence) block = { ours: fence[1].toLowerCase() === 'leditor', lines: [line] }
      // A small model may leave the fence out.
      else if (BARE.test(line)) {
        if (readJson(line) === undefined) block = { ours: true, bare: true, lines: ['', line] }
        else actions.push(...readBlock(line))
      }
      // The start of either: not known yet what it is.
      else if (ended || i < lines.length - 1 || !/^\s*(`{1,2}|\{\s*("d?o?"?\s*)?)$/.test(line)) text.push(line)
      return
    }
    block.lines.push(line)
    if (block.bare) {
      const body = block.lines.join('\n')
      if (readJson(body) === undefined) return
      actions.push(...readBlock(body))
      block = null
      return
    }
    const end = /^(.*?)(?:`{3,}|~{3,})\s*$/.exec(line)
    if (!end) return
    const body = [...block.lines.slice(1, -1), end[1]].join('\n')
    // Some models name the language of the block instead.
    if (block.ours || isAction(body)) actions.push(...readBlock(body))
    else text.push(...block.lines)
    block = null
  })
  // Assigned in the callback, which the compiler does not follow.
  const open = block as { ours: boolean; lines: string[] } | null
  let writing = false
  if (open && !ended) {
    const name = /^\s*`{3,}(\w*)$/.exec(open.lines[0])?.[1].toLowerCase()
    writing = open.ours
    const unknown = open.lines.length === 1 && name !== undefined && 'leditor'.startsWith(name)
    if (!open.ours && !unknown) text.push(...open.lines)
  } else if (open) {
    if (open.ours) actions.push(...readBlock(open.lines.slice(1).join('\n')))
    else text.push(...open.lines)
  }
  return { text: text.join('\n'), actions: joinEdits(actions), writing }
}

/** Edits of several blocks are one set. */
function joinEdits(actions: ChatAction[]): ChatAction[] {
  const edits = actions.flatMap((a) => (a.do === 'edit' ? a.edits : []))
  const spaces = actions.some((a) => a.do === 'edit' && a.spaces)
  const first = actions.findIndex((a) => a.do === 'edit')
  // The same thing asked for twice is done once.
  const again = (a: ChatAction, i: number): boolean =>
    actions.some((b, j) => j < i && JSON.stringify(a) === JSON.stringify(b))
  return actions.flatMap((a, i): ChatAction[] => (a.do !== 'edit' ? (again(a, i) ? [] : [a]) : i === first ? [{ do: 'edit', edits, ...(spaces && { spaces }) }] : []))
}

// --- Cards and chapters ---

/** Texts by field id: a model may use the field's name, or one there is not. */
export function cardFields(raw: Record<string, string>, known: FieldName[]): Record<string, string> {
  const fields: Record<string, string> = {}
  const add = (id: string, text: string): void => {
    fields[id] = (fields[id] ? `${fields[id]}\n${text}` : text).slice(0, MAX_FIELD_CHARS)
  }
  for (const [key, text] of Object.entries(raw)) {
    const field = known.find((f) => f.id === key) ?? known.find((f) => foldText(f.label) === foldText(key.trim()))
    if (field) add(field.id, text)
    else {
      const spare = known.find((f) => f.id === 'notes') ?? known[known.length - 1]
      if (spare) add(spare.id, `${key}: ${text}`)
    }
  }
  return fields
}

/** What is new for a card: other names, and texts it does not have yet. */
export function cardAdditions(
  card: StoryCard,
  action: { name: string; aliases: string[] },
  fields: Record<string, string>
): { aliases: string[]; fields: Record<string, string> } {
  const names = new Set([card.name, ...card.aliases].map((n) => foldText(n.trim())))
  const aliases = [action.name, ...action.aliases].filter((n) => {
    const folded = foldText(n)
    return !names.has(folded) && !!names.add(folded)
  })
  const news = Object.entries(fields).filter(([id, text]) => !foldText(card.fields[id] ?? '').includes(foldText(text)))
  return { aliases, fields: Object.fromEntries(news) }
}

/** The card with the additions; what the author wrote stays. */
export function addToCard(card: StoryCard, more: { aliases: string[]; fields: Record<string, string> }): StoryCard {
  const fields = { ...card.fields }
  for (const [id, text] of Object.entries(more.fields)) {
    fields[id] = (fields[id]?.trim() ? `${fields[id].trimEnd()}\n${text}` : text).slice(0, MAX_FIELD_CHARS)
  }
  return { ...card, aliases: [...card.aliases, ...more.aliases], fields }
}

/** A chapter by the title the model gave; null when there is none, or several. */
export function findChapter<T extends { title: string }>(docs: T[], title: string): T | null {
  const wanted = foldText(title.trim())
  if (!wanted) return null
  const same = docs.filter((d) => foldText(d.title.trim()) === wanted)
  if (same.length > 0) return same.length === 1 ? same[0] : null
  const near = docs.filter((d) => {
    const own = foldText(d.title.trim())
    // "Chapter 1" is not "Chapter 12".
    return own !== '' && ` ${own.replace(/[^\p{L}\p{N}]+/gu, ' ')} `.includes(` ${wanted.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `)
  })
  return near.length === 1 ? near[0] : null
}
