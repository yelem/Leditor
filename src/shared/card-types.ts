/**
 * Story cards: characters, places, things and events of a book, kept in the
 * project's cards.json. A card is one for the whole project; canvases, the
 * cards panel and the assistant all show the same one.
 */

import { type CanvasColor, isCanvasColor } from './canvas-types'
import { IMAGE_SRC_PATTERN } from './image-types'
import type { TreeNode } from './project-types'

export const CARDS_VERSION = 1

export const CARD_KINDS = ['character', 'place', 'item', 'event'] as const
export type CardKind = (typeof CARD_KINDS)[number]

/** A field of a kind of card. Built-in ones have no label: it is translated. One
 * of the author's own may have lost its name; its texts are kept all the same. */
export interface CardFieldDef {
  id: string
  label?: string
}

export interface CardKindSettings {
  color: CanvasColor
  fields: CardFieldDef[]
}

/** Where in the book a piece of a field comes from. */
export interface CardSource {
  field: string
  docId: string
  /** The exact words of the chapter. */
  quote: string
}

export interface StoryCard {
  id: string
  kind: CardKind
  name: string
  /** Other names the text uses. */
  aliases: string[]
  /**
   * The folder or work the card belongs to ('' — chapters outside folders,
   * null — every work of the project). See cardWork().
   */
  workId: string | null
  /** Picture, `images/<file>`. */
  image: string | null
  /** Texts by field id. */
  fields: Record<string, string>
  sources: CardSource[]
}

export interface ProjectCards {
  version: number
  kinds: Record<CardKind, CardKindSettings>
  cards: StoryCard[]
  /**
   * Cards follow a book that is moved. Up to 1.0.40 they did not: files
   * without this mark are put right once, see rehomeCards().
   */
  homesChecked?: boolean
}

/** Built-in fields; their labels are `card.field.<id>` translations. */
export const BUILTIN_FIELDS: Record<CardKind, string[]> = {
  character: ['role', 'appearance', 'personality', 'speech', 'abilities', 'goal', 'background', 'notes'],
  place: ['description', 'atmosphere', 'notes'],
  item: ['description', 'meaning', 'notes'],
  event: ['when', 'description', 'consequences', 'notes']
}

const KIND_COLORS: Record<CardKind, CanvasColor> = {
  character: 'orange',
  place: 'green',
  item: 'blue',
  event: 'purple'
}

export const MAX_NAME_CHARS = 200
export const MAX_FIELD_CHARS = 20000

export function defaultCards(): ProjectCards {
  const kinds = Object.fromEntries(
    CARD_KINDS.map((kind) => [
      kind,
      { color: KIND_COLORS[kind], fields: BUILTIN_FIELDS[kind].map((id) => ({ id })) }
    ])
  ) as Record<CardKind, CardKindSettings>
  return { version: CARDS_VERSION, kinds, cards: [], homesChecked: true }
}

// --- Safe reading ---

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/
const isId = (v: unknown): v is string => typeof v === 'string' && ID_PATTERN.test(v)

/** Field ids are object keys: not one every object already has (toString…). */
const isFieldId = (v: unknown): v is string => isId(v) && !(v in {})

function sanitizeKind(kind: CardKind, raw: unknown): CardKindSettings {
  const fallback = defaultCards().kinds[kind]
  if (!isRecord(raw)) return fallback
  const seen = new Set<string>()
  const fields: CardFieldDef[] = []
  for (const f of Array.isArray(raw.fields) ? raw.fields : fallback.fields) {
    if (!isRecord(f) || !isFieldId(f.id) || seen.has(f.id)) continue
    const label = typeof f.label === 'string' ? f.label.trim().slice(0, 100) : ''
    seen.add(f.id)
    fields.push(label ? { id: f.id, label } : { id: f.id })
  }
  return { color: isCanvasColor(raw.color) ? raw.color : fallback.color, fields }
}

function sanitizeCard(raw: unknown): StoryCard | null {
  if (!isRecord(raw) || !isId(raw.id)) return null
  const fields: Record<string, string> = {}
  if (isRecord(raw.fields)) {
    for (const [id, value] of Object.entries(raw.fields)) {
      if (isFieldId(id) && typeof value === 'string' && value) fields[id] = value.slice(0, MAX_FIELD_CHARS)
    }
  }
  return {
    id: raw.id,
    kind: CARD_KINDS.includes(raw.kind as CardKind) ? (raw.kind as CardKind) : 'character',
    name: typeof raw.name === 'string' ? raw.name.slice(0, MAX_NAME_CHARS) : '',
    aliases: Array.isArray(raw.aliases)
      ? [
          ...new Set(
            raw.aliases
              .filter((a): a is string => typeof a === 'string')
              .map((a) => a.trim().slice(0, MAX_NAME_CHARS))
              .filter(Boolean)
          )
        ].slice(0, 50)
      : [],
    workId: raw.workId === null ? null : raw.workId === '' || isId(raw.workId) ? raw.workId : null,
    image: typeof raw.image === 'string' && IMAGE_SRC_PATTERN.test(raw.image) ? raw.image : null,
    fields,
    sources: Array.isArray(raw.sources)
      ? raw.sources
          .filter(
            (s): s is Record<string, unknown> =>
              isRecord(s) && isFieldId(s.field) && isId(s.docId) && typeof s.quote === 'string' && s.quote !== ''
          )
          .slice(0, 500)
          .map((s) => ({
            field: s.field as string,
            docId: s.docId as string,
            quote: (s.quote as string).slice(0, 2000)
          }))
      : []
  }
}

export function sanitizeCards(raw: unknown): ProjectCards {
  if (!isRecord(raw)) return defaultCards()
  const kinds = isRecord(raw.kinds) ? raw.kinds : {}
  const ids = new Set<string>()
  const cards: StoryCard[] = []
  for (const r of Array.isArray(raw.cards) ? raw.cards : []) {
    const card = sanitizeCard(r)
    if (!card || ids.has(card.id)) continue
    ids.add(card.id)
    cards.push(card)
  }
  return {
    version: CARDS_VERSION,
    kinds: Object.fromEntries(CARD_KINDS.map((k) => [k, sanitizeKind(k, kinds[k])])) as ProjectCards['kinds'],
    cards,
    ...(raw.homesChecked === true ? { homesChecked: true } : {})
  }
}

// --- Which work a card is of ---

const holds = (node: TreeNode, id: string): boolean =>
  node.id === id || node.children.some((c) => holds(c, id))

/** The top-level folder a node is in, or '' when it is in none. */
export function workOf(tree: TreeNode[], nodeId: string | null): string {
  if (!nodeId) return ''
  const top = tree.find((n) => holds(n, nodeId))
  return top?.type === 'folder' ? top.id : ''
}

/**
 * Whether a card is shown in a work. The folder it was made in may since have
 * been put into another one: the card is then of the work that holds it. A
 * card whose folder is nowhere in the tree is shown everywhere, unless that
 * folder is in the trash (and may come back with it).
 */
export function cardInWork(
  card: Pick<StoryCard, 'workId'>,
  workId: string,
  tree: TreeNode[],
  trash: ReadonlyArray<{ node: TreeNode }>
): boolean {
  if (card.workId === null) return true
  if (card.workId === '') return workId === ''
  const home = card.workId
  if (tree.some((n) => holds(n, home))) return workOf(tree, home) === workId
  return !trash.some((item) => holds(item.node, home))
}

/** Cards on each canvas, by its id. */
export type CardPlaces = Record<string, string[]>

/**
 * Cards whose book has left the folder they are kept under, given to the
 * book's present work. Where a card belongs is told by the chapters it quotes
 * and the canvases it is on: all of them have to be in one other work.
 * With `before` (the tree before a move) only cards that this move has
 * parted from their book are changed, and never what the author chose.
 */
export function rehomeCards(cards: StoryCard[], tree: TreeNode[], places: CardPlaces, before?: TreeNode[]): StoryCard[] {
  const placedOn = new Map<string, string[]>()
  for (const [canvasId, ids] of Object.entries(places)) {
    for (const id of ids) placedOn.set(id, [...(placedOn.get(id) ?? []), canvasId])
  }
  const worksIn = (nodes: TreeNode[], card: StoryCard): Set<string> =>
    new Set(
      [...new Set([...card.sources.map((s) => s.docId), ...(placedOn.get(card.id) ?? [])])]
        .filter((id) => nodes.some((n) => holds(n, id)))
        .map((id) => workOf(nodes, id))
    )
  let changed = false
  const next = cards.map((card) => {
    const home = card.workId
    // Of every work, or its folder is in the trash or gone.
    if (home === null || (home !== '' && !tree.some((n) => holds(n, home)))) return card
    const works = worksIn(tree, card)
    if (works.size !== 1 || works.has(workOf(tree, home))) return card
    if (before) {
      const was = workOf(before, home)
      // Its own folder was moved, or it was not with its book before either.
      if (was !== workOf(tree, home) || !worksIn(before, card).has(was)) return card
    }
    changed = true
    return { ...card, workId: [...works][0] }
  })
  return changed ? next : cards
}

// --- Names in a text ---

const LETTER = /[\p{L}\p{N}]/u

/** Quotes, dashes and spaces that differ in typing only; same length. */
const foldChar = (ch: string): string => {
  if ('«»“”„‟"'.includes(ch)) return '"'
  if ('‘’‚‛`´'.includes(ch)) return "'"
  if ('‐‑‒–—―−'.includes(ch)) return '-'
  if (/\s/.test(ch)) return ' '
  if (ch === 'ё') return 'е'
  if (ch === 'Ё') return 'Е'
  return ch
}

export function foldText(text: string): string {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const low = foldChar(text[i]).toLowerCase()
    out += low.length === 1 ? low : text[i]
  }
  return out
}

/** Endings a Cyrillic name takes in the cases: «Анна», «Анны», «Анной». */
const CYRILLIC_WORD = /^[а-яіїєґ'-]+$/i
const VOWEL_END = /[аеиоуыэюяйьіїє]$/i

/** Case endings of names, as folded text has them. */
const endings = (list: string): Set<string> => new Set(list.split(' '))
/** Of names that end in a vowel, й or ь, which the stem goes without. */
const SOFT_ENDINGS = endings(
  'а я о е у ю и ы і ї є й ь ой ей ою ею єю ом ем єм им ым ім їм ам ям ах ях ів їв ами ями еві єві ' +
    'ая яя ое ую юю ий ый ій ого его ому ему ых их іх ыми ими іми ьи ью ья ье ия ию ии ие ием ія ію ії ієм ієві'
)
/** Of names that end in a consonant: "Lev" is not found in "левой" (left). */
const HARD_ENDINGS = endings('а у е и ы і ом ем ым им ов ев ів ам ах ами ові еві')

/** The part of a name's word its case endings are added to. */
function stem(word: string): { base: string; endings: Set<string> | null } {
  if (!CYRILLIC_WORD.test(word) || word.length < 3) return { base: word, endings: null }
  if (!VOWEL_END.test(word)) return { base: word, endings: HARD_ENDINGS }
  return { base: word.replace(/[ыиі]й$|.$/, ''), endings: SOFT_ENDINGS }
}

/** Whether a name is in a text (folded with foldText), in any case form. */
export function nameInText(name: string, folded: string): boolean {
  const words = foldText(name).split(' ').filter(Boolean).map(stem)
  if (words.length === 0) return false
  const first = words[0].base
  for (let at = folded.indexOf(first); at !== -1; at = folded.indexOf(first, at + 1)) {
    if (at > 0 && LETTER.test(folded[at - 1])) continue
    let pos = at
    const matched = words.every(({ base, endings: allowed }, i) => {
      if (i > 0) {
        if (folded[pos] !== ' ') return false
        pos += 1
      }
      if (!folded.startsWith(base, pos)) return false
      pos += base.length
      const end = pos
      while (pos < folded.length && LETTER.test(folded[pos])) pos += 1
      return pos === end || allowed?.has(folded.slice(end, pos)) === true
    })
    if (matched) return true
  }
  return false
}

/** The card a name stands for (also in another case form), if there is one. */
export function findCardByName(cards: StoryCard[], name: string): StoryCard | null {
  const folded = foldText(name.trim())
  if (!folded) return null
  const names = (c: StoryCard): string[] => [c.name, ...c.aliases].filter((n) => n.trim().length > 1)
  const found =
    cards.find((c) => names(c).some((n) => foldText(n.trim()) === folded)) ??
    cards.find((c) => names(c).some((n) => nameInText(n, folded) && n.length * 2 >= folded.length))
  if (found) return found
  // A part of a full name ("Gray" of "Anna Gray"), if only one card has it.
  if (folded.length < 3 || folded.includes(' ')) return null
  const partly = cards.filter((c) =>
    names(c).some((n) => n.trim().includes(' ') && n.split(/\s+/).some((w) => w.length > 2 && nameInText(w, folded) && w.length * 2 >= folded.length))
  )
  return partly.length === 1 ? partly[0] : null
}
