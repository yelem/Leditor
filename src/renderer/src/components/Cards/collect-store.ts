import { useSyncExternalStore } from 'react'
import type { AiChatMessage } from '@shared/ai-types'
import { type CardKind, type ProjectCards, type StoryCard } from '@shared/card-types'
import {
  type ChapterText,
  type Contradiction,
  type FieldName,
  type FoundCard,
  type FoundRelation,
  type Statement,
  cardsRequest,
  contradictionsRequest,
  joinByNames,
  joinCards,
  joinSame,
  mergeCards,
  mergeRelations,
  nameWithAliases,
  parseReply,
  portions,
  quoteFinder,
  readContradictions,
  readRelationsSummary,
  readSummary,
  relationPairs,
  relationsRequest,
  relationsSummaryRequest,
  sameList,
  sameRequest,
  statementGroups,
  summaryGroups,
  summaryRequest,
  withPresence
} from '@shared/story-extract'
import { documentToText } from '@shared/document-text'
import { flushAll } from '@renderer/lib/flush-registry'
import type { CollectTask } from './cards-ui'

/**
 * A run of the assistant over chapters. It lives outside the dialog: the
 * dialog may be closed to look at a chapter, and what was found is still
 * there when it is opened again.
 */
export interface CollectRun {
  path: string
  workId: string
  task: CollectTask
  state: 'running' | 'done' | 'error'
  done: number
  total: number
  error: unknown
  /** Reading the chapters, then writing up what was noted. */
  phase: 'reading' | 'writing'
  startedAt: number
  phaseAt: number
  /** When the last request was done. */
  doneAt: number
  /** Stopped by the user before the end. */
  stopped: boolean
  /** Requests on their way: what they read, and what the model does. */
  active: Array<{ id: string; titles: string[]; state: 'waiting' | 'thinking' | 'writing' }>
  /** Facts left out because their quote is not in the book. */
  unproven: number
  /** Requests whose reply could not be read, after a second try. */
  skipped: number
  cards: FoundCard[]
  relations: FoundRelation[]
  contradictions: Contradiction[]
  /** What the user checked or unchecked, by id; else see isPicked() and isTaken(). */
  picked: Record<string, boolean>
}

let run: CollectRun | null = null
/** How many requests are on their way at once (as in proofreading). */
const CONCURRENCY = 3
/** Pairs of related ones whose relations are summed up in one request. */
const PAIRS_AT_ONCE = 40
let subscribed = false
let seq = 0
/** Ends the reading early; what was read is still written up. */
let endReading: (() => void) | null = null
const listeners = new Set<() => void>()

function set(next: CollectRun | null): void {
  run = next
  listeners.forEach((fn) => fn())
}

export const useCollectRun = (): CollectRun | null =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => run
  )

/** Stop a run and forget what it found. */
export function dropRun(): void {
  abortAll()
  set(null)
}

function abortAll(): void {
  seq++
  endReading = null
  for (const { id } of run?.active ?? []) void window.api.ai.abort(id)
}

/** Stop a run; what it found so far stays, written up if it is cards. */
export function stopRun(): void {
  if (run?.state !== 'running') return
  if (endReading && run.cards.some((c) => c.facts.length > 0)) {
    endReading()
    return
  }
  abortAll()
  if (run.cards.length + run.relations.length + run.contradictions.length === 0) set(null)
  else set({ ...run, state: 'done', stopped: true, active: [] })
}

/** What the model does with a request, from the main process. */
function listen(): void {
  if (subscribed) return
  subscribed = true
  window.api.ai.onStream((e) => {
    if (e.type !== 'thinking' && e.type !== 'delta') return
    if (!run?.active.some((a) => a.id === e.requestId)) return
    const state = e.type === 'thinking' ? 'thinking' : 'writing'
    set({ ...run, active: run.active.map((a) => (a.id === e.requestId ? { ...a, state } : a)) })
  })
}

/** Edit what was found (a corrected fact, a changed name). */
export function changeRun(patch: Partial<Pick<CollectRun, 'cards' | 'relations' | 'picked'>>): void {
  if (run) set({ ...run, ...patch })
}

/** Two found cards are about the same one, says the author. */
export function joinFound(id: string, otherId: string): void {
  const card = run?.cards.find((c) => c.id === id)
  const other = run?.cards.find((c) => c.id === otherId)
  if (!run || !card || !other) return
  // The author's card stays what the other is added to.
  const [a, b] = other.existing && !card.existing ? [other, card] : [card, other]
  const joined = { ...joinCards([a, b], null, a.name), id }
  changeRun({
    cards: run.cards.filter((c) => c !== other).map((c) => (c === card ? joined : c)),
    picked: { ...run.picked, [id]: true }
  })
}

/** They are not the same: back to the cards as they were found. */
export function splitFound(id: string): void {
  if (!run) return
  changeRun({ cards: run.cards.flatMap((c) => (c.id === id && c.parts ? c.parts : [c])) })
}

/** A relation without a proof is left out unless the user takes it. */
export const isPicked = (r: CollectRun, item: { id: string; source?: unknown }): boolean =>
  r.picked[item.id] ?? item.source !== null

/** Whether a card is kept: those with something to say, but for episodes. */
export const isTaken = (r: CollectRun, card: FoundCard): boolean =>
  r.picked[card.id] ?? (card.facts.length > 0 && !card.minor)

export interface CollectOptions {
  path: string
  workId: string
  task: CollectTask
  chapters: Array<{ id: string; title: string }>
  kinds: CardKind[]
  /** Cards of the work, and the fields each kind has. */
  cards: StoryCard[]
  settings: ProjectCards['kinds']
  fields: Record<CardKind, FieldName[]>
  titleOf: (docId: string) => string
}

const newId = (): string => crypto.randomUUID()

export async function startRun(o: CollectOptions): Promise<void> {
  dropRun()
  listen()
  const mine = seq
  const alive = (): boolean => mine === seq
  set({
    path: o.path,
    workId: o.workId,
    task: o.task,
    state: 'running',
    done: 0,
    total: 1,
    error: null,
    phase: 'reading',
    startedAt: Date.now(),
    phaseAt: Date.now(),
    doneAt: 0,
    stopped: false,
    active: [],
    skipped: 0,
    unproven: 0,
    cards: [],
    relations: [],
    contradictions: [],
    picked: {}
  })
  const update = (patch: Partial<CollectRun>): void => {
    if (alive() && run) set({ ...run, ...patch })
  }
  let enough = false
  const reading = (): boolean => alive() && !enough
  /** One request; a reply that is not what was asked for is tried once more. */
  const ask = async (messages: AiChatMessage[], key: string, titles: string[], ofText = true): Promise<Record<string, unknown> | null> => {
    for (let attempt = 0; attempt < 2 && alive(); attempt++) {
      const id = newId()
      update({ active: [...(run?.active ?? []), { id, titles, state: 'waiting' }] })
      try {
        const phase = run?.phase
        const reply = parseReply(
          await window.api.ai.complete(id, messages).catch((err: unknown) => {
            // Given up by the user, who has enough: not a failure.
            if (enough && phase === 'reading') return null
            throw err
          }) ?? '',
          key
        )
        if (reply) return reply
        if (enough && phase === 'reading') return null
      } finally {
        update({ active: (run?.active ?? []).filter((a) => a.id !== id) })
      }
    }
    if (alive() && ofText) update({ skipped: (run?.skipped ?? 0) + 1 })
    return null
  }

  try {
    await flushAll()
    const texts: ChapterText[] = []
    for (const c of o.chapters) {
      const doc = await window.api.document.load(o.path, c.id)
      if (!alive()) return
      if (doc) texts.push({ ...c, text: documentToText(doc) })
    }
    const parts = portions(texts)
    const findQuote = quoteFinder(texts)
    // A comparison follows the reading of the chapters.
    const extra = o.task === 'relations' ? 0 : 1
    update({ total: parts.length + extra })

    let cards: FoundCard[] = []
    let relations: FoundRelation[] = []
    let done = 0
    if (o.task === 'cards') {
      endReading = () => {
        enough = true
        endReading = null
        for (const { id } of run?.active ?? []) void window.api.ai.abort(id)
      }
    }
    await inParallel(parts, reading, async (part) => {
      const titles = part.map((c) => c.title)
      if (o.task === 'relations') {
        const reply = await ask(relationsRequest(part, o.cards.map((c) => c.name).filter(Boolean)), 'relations', titles)
        if (!alive()) return
        if (reply) relations = mergeRelations(relations, reply, o.cards, findQuote, newId)
      } else {
        const known = [...o.cards.filter((c) => o.kinds.includes(c.kind)), ...cards.filter((c) => !c.existing)]
        const reply = await ask(cardsRequest(part, o.kinds, o.fields, known.filter((c) => c.name).map(nameWithAliases), o.task === 'cards' ? 'cards' : 'check'), 'cards', titles)
        if (!alive()) return
        const onUnproven = (): void => update({ unproven: (run?.unproven ?? 0) + 1 })
        if (reply) cards = mergeCards(cards, reply, { kinds: o.kinds, fields: o.fields, existing: o.cards, findQuote, newId, onUnproven })
      }
      update({ done: ++done, doneAt: Date.now(), cards: o.task === 'cards' ? cards : [], relations })
    })
    if (!alive()) return
    endReading = null

    if (o.task === 'relations') {
      // Parts of the book name the relation of two in different words: one label for a drawing.
      const pairs = relationPairs(relations)
      if (pairs.length > 0) {
        update({ phase: 'writing', phaseAt: Date.now(), done: 0, total: Math.ceil(pairs.length / PAIRS_AT_ONCE) })
        done = 0
        const chunks = Array.from({ length: Math.ceil(pairs.length / PAIRS_AT_ONCE) }, (_, i) => pairs.slice(i * PAIRS_AT_ONCE, (i + 1) * PAIRS_AT_ONCE))
        await inParallel(chunks, alive, async (chunk) => {
          const reply = await ask(relationsSummaryRequest(chunk, o.cards), 'relations', [], false)
          if (!alive()) return
          if (reply) relations = readRelationsSummary(relations, reply, chunk, o.cards, newId)
          update({ done: ++done, doneAt: Date.now(), relations })
        })
        if (!alive()) return
      }
    } else {
      // Requests on their way at once do not know what the others find, and
      // one is called by many names: see who is the same before writing up.
      update({ phase: 'writing', phaseAt: Date.now(), done: 0, total: 2 })
      cards = joinByNames(withPresence(cards, texts, o.cards), o.cards)
      const same = sameList(cards, o.cards)
      if (same) {
        const reply = await ask(sameRequest(same, o.titleOf), 'same', [], false)
        if (!alive()) return
        if (reply) cards = joinSame(cards, reply, same)
      }
    }

    if (o.task === 'cards') {
      cards = withPresence(cards, texts, o.cards)
      const groups = summaryGroups(cards)
      update({ cards, phase: 'writing', phaseAt: Date.now(), done: 0, total: groups.length })
      done = 0
      await inParallel(groups, alive, async (group) => {
        const reply = await ask(summaryRequest(group, texts, o.fields, o.cards), 'cards', [])
        if (!alive()) return
        if (reply) {
          const written = new Map(readSummary(reply, group, texts, o.fields, newId).map((c) => [c.id, c]))
          cards = cards.map((c) => written.get(c.id) ?? c)
        }
        update({ done: ++done, doneAt: Date.now(), cards })
      })
      if (!alive()) return
      // A name with nothing worth keeping behind it is no card.
      update({ cards: cards.filter((c) => c.facts.length > 0) })
    }

    if (o.task === 'contradictions') {
      const label = (kind: CardKind, id: string): string => o.fields[kind].find((f) => f.id === id)?.label ?? id
      const statements: Statement[] = [
        // Only what is proven by the text is compared, and the author's cards.
        ...cards.flatMap((c) =>
          c.facts.map((f) => ({ name: c.name, field: label(c.kind, f.field), text: f.text, source: f.sources[0] }))
        ),
        ...o.cards.flatMap((c) =>
          o.settings[c.kind].fields.flatMap((f) =>
            (c.fields[f.id] ?? '')
              .split('\n')
              .filter((l) => l.trim())
              .map((text) => ({ name: c.name, field: label(c.kind, f.id), text: text.slice(0, 1000), source: null }))
          )
        )
      ]
      const groups = statementGroups(statements)
      done = 0
      update({ phase: 'writing', phaseAt: Date.now(), done: 0, total: Math.max(1, groups.length) })
      const found: Contradiction[] = []
      await inParallel(groups, alive, async (group) => {
        const reply = await ask(contradictionsRequest(group, o.titleOf), 'contradictions', [])
        if (!alive()) return
        if (reply) found.push(...readContradictions(reply, group, newId))
        update({ done: ++done, doneAt: Date.now(), contradictions: [...found] })
      })
    }
    if (alive()) update({ state: 'done' })
  } catch (error) {
    // Stopped by the user: the run is gone already.
    if (!alive()) return
    abortAll()
    if (run) set({ ...run, state: 'error', error, active: [] })
  }
}

/** Work through a list, a few at a time; the first failure ends it. */
async function inParallel<T>(list: T[], alive: () => boolean, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  let failed = false
  const worker = async (): Promise<void> => {
    while (next < list.length && !failed && alive()) {
      try {
        await work(list[next++])
      } catch (error) {
        failed = true
        throw error
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, list.length) }, worker))
}
