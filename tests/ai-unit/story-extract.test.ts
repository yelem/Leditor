import { test } from 'node:test'
import assert from 'node:assert/strict'
import { type StoryCard, defaultCards } from '@shared/card-types'
import type { CanvasItem } from '@shared/canvas-types'
import { richFromText } from '@shared/canvas-types'
import { MAX_CANVAS_CHARS, canvasToText } from '@shared/canvas-text'
import { cardsPart, MAX_CARDS_CHARS } from '@shared/chat-prompt'
import { sanitizeChatContext } from '@shared/context-selection'
import {
  type FoundCard,
  joinByNames,
  joinSame,
  mergeCards,
  mergeRelations,
  minutesLeft,
  parseReply,
  portions,
  quoteFinder,
  readContradictions,
  readRelationsSummary,
  readSummary,
  relationPairs,
  relationsSummaryRequest,
  sameList,
  sameRequest,
  statementGroups,
  summaryGroups,
  summaryRequest,
  withFacts,
  withPresence
} from '@shared/story-extract'

const ch = (id: string, text: string) => ({ id, title: id, text })
let n = 0
const newId = (): string => `id${++n}`
const card = (id: string, name: string, more: Partial<StoryCard> = {}): StoryCard => ({
  id, kind: 'character', name, aliases: [], workId: null, image: null, fields: {}, sources: [], ...more
})
const kinds = defaultCards().kinds
const fields = Object.fromEntries(
  Object.entries(kinds).map(([k, v]) => [k, v.fields.map((f) => ({ id: f.id, label: f.id }))])
) as never

test('chapters are cut at paragraph ends and nothing is lost', () => {
  const text = Array.from({ length: 50 }, (_, i) => `Paragraph ${i} ${'x'.repeat(80)}`).join('\n')
  const parts = portions([ch('a', text), ch('b', 'short'), ch('c', '  \n ')], 1000)
  assert.ok(parts.length > 3)
  for (const p of parts) assert.ok(p.reduce((s, c) => s + c.text.length, 0) <= 1100)
  assert.equal(parts.flat().filter((c) => c.id === 'a').map((c) => c.text).join('\n'), text)
  assert.ok(!parts.flat().some((c) => c.id === 'c'))
  const long = portions([ch('a', 'y'.repeat(2500))], 1000)
  assert.equal(long.flat().map((c) => c.text).join('').length, 2500)
})

test('a quote is found in spite of typing differences, in the words of the chapter', () => {
  const find = quoteFinder([ch('a', '— Её звали   «Ёлка», — сказал он.\nНовый абзац здесь.')])
  assert.deepEqual(find('- ее звали "елка"'), { docId: 'a', quote: 'Её звали   «Ёлка' })
  assert.deepEqual(find('НОВЫЙ АБЗАЦ'), { docId: 'a', quote: 'Новый абзац' })
})

test('an invented, tiny or cross-paragraph quote is refused', () => {
  const find = quoteFinder([ch('a', 'Она вошла в дом.\nОн ждал её у окна (долго).')])
  assert.equal(find('Она вышла из дома'), null)
  assert.equal(find('дом'), null)
  assert.equal(find('Она вошла в дом. Он ждал её у окна'), null)
  assert.equal(find(42), null)
  // Every piece of a cut quote has to be there.
  assert.deepEqual(find('Она вошла в дом... Он ждал её у окна')?.quote, 'Он ждал её у окна')
  assert.equal(find('Она вошла в дом... и умерла там же'), null)
  // Characters that mean something in a pattern.
  assert.equal(find('ждал её у окна (долго')?.quote, 'ждал её у окна (долго')
  assert.equal(find('ждал .* окна (.+)+$'), null)
})

test('a reply is read through what is written around it', () => {
  assert.deepEqual(parseReply('Вот: ```json\n{"cards":[{"name":"a}\\"{"}]}\n``` ок', 'cards'), { cards: [{ name: 'a}"{' }] })
  assert.deepEqual(parseReply('<think>{"cards":[1]}</think>{"cards":[]}', 'cards'), { cards: [] })
  // Cut off: the pieces inside are not taken for the reply.
  assert.equal(parseReply('{"cards":[{"name":"a","facts":[]},{"na', 'cards'), null)
  assert.equal(parseReply('Sorry', 'cards'), null)
  assert.equal(parseReply('{"cards": 5}', 'cards'), null)
})

test('found cards: one name in all its forms, unknown kinds and fields dropped', () => {
  const findQuote = quoteFinder([ch('a', 'Анна вошла в тёмную комнату.')])
  const options = { kinds: ['character' as const], fields, existing: [card('c1', 'Борис Волков')], findQuote, newId, onUnproven: () => dropped++ }
  let dropped = 0
  const one = { cards: [
    { kind: 'character', name: 'Анна', facts: [{ field: 'role', text: 'Героиня', quote: 'Анна вошла в тёмную комнату' }, { field: '__proto__', text: 'x' }, { field: 'role', text: 'героиня.', quote: '' }] },
    { kind: 'character', name: 'Волков', aliases: [7, 'Боря'], facts: 'no' },
    { kind: 'place', name: 'Дом', facts: [] }, null, 5
  ] }
  let found: FoundCard[] = mergeCards([], one, options)
  found = mergeCards(found, { cards: [{ kind: 'character', name: 'Анны', facts: [{ field: 'goal', text: 'Уйти', quote: 'нет такого' }] }] }, options)
  assert.equal(found.length, 2)
  // A fact without words of the book behind it is no fact.
  assert.deepEqual(found[0].facts.map((f) => [f.field, f.sources.length]), [['role', 1]])
  assert.equal(dropped, 1)
  assert.equal(found[1].existing, 'c1')
  assert.equal(found[1].name, 'Борис Волков')
})

test('accepted facts are added below what the author wrote', () => {
  const src = { docId: 'a', quote: 'quote words' }
  const before = card('c', 'Анна', { fields: { role: 'Моё описание' }, aliases: ['Аня'] })
  const after = withFacts(before, [{ field: 'role', text: 'Сестра', sources: [src] }, { field: 'role', text: 'моё описание!', sources: [] }], ['Аня', 'Анюта'])
  assert.equal(after.fields.role, 'Моё описание\nСестра')
  assert.deepEqual(after.aliases, ['Аня', 'Анюта'])
  assert.equal(before.fields.role, 'Моё описание')
  assert.deepEqual(withFacts(after, [{ field: 'role', text: 'Сестра', sources: [src, src] }], []), after)
})

test('notes are written up: one text per field, resting on notes only', () => {
  const chapters = [ch('a', 'Анна вошла.'), ch('b', 'Анну ждали. Борис спал.'), ch('c', 'Пусто.'), ch('d', 'Анна ушла.')]
  const fact = (field: string, text: string, docId: string) => ({ id: newId(), field, text, sources: [{ docId, quote: `${text} q` }] })
  const base = { kind: 'character' as const, aliases: [], existing: null, chapters: [], minor: false }
  const cards: FoundCard[] = withPresence([
    { ...base, id: 'B', name: 'Борис', facts: [fact('role', 'Брат', 'b')] },
    { ...base, id: 'A', name: 'Анна', facts: [fact('goal', 'Вернуться', 'd'), fact('goal', 'Уйти', 'a')] },
    { ...base, id: 'C', name: 'Никто', facts: [] }
  ], chapters, [])
  assert.deepEqual(cards.map((c) => [c.name, c.chapters.join(''), c.minor]), [['Анна', 'abd', false], ['Борис', 'b', true], ['Никто', '', true]])
  // By a part of the full name, unless two of them have it.
  const full = withPresence([{ ...base, id: 'A', name: 'Анна Грей', facts: [] }, { ...base, id: 'G', name: 'Борис Грей', facts: [] }], [...chapters, ch('e', 'Грей молчал.')], [])
  assert.deepEqual(full.map((c) => c.chapters.join('')), ['abd', 'b'])
  const [group] = summaryGroups(cards)
  assert.deepEqual(group.map((c) => c.name), ['Анна', 'Борис'])
  assert.equal(summaryGroups(cards, 10).length, 2)
  // In the order of the book, whichever reply came first.
  const user = summaryRequest(group, chapters, fields, [])[1].content as string
  assert.ok(user.indexOf('1. [a] goal: Уйти') < user.indexOf('2. [d] goal: Вернуться'))
  const [anna, boris] = readSummary({ cards: [{ card: 1, fields: [
    { field: 'goal', text: 'Сначала уйти, потом вернуться', from: [1, 2, 2, 99, 'x'] },
    { field: 'role', text: 'Королева', from: [] }, { field: 'evil', text: 'x', from: [1] }, null
  ] }] }, group, chapters, fields, newId)
  assert.deepEqual(anna.facts.map((f) => [f.field, f.text, f.sources.map((s) => s.docId).join('')]), [['goal', 'Сначала уйти, потом вернуться', 'ad']])
  // Left out of the reply: its notes stay.
  assert.equal(boris.facts[0].text, 'Брат')
})

test('relations: only between known cards', () => {
  const cards = [card('a', 'Анна'), card('b', 'Борис')]
  const r = mergeRelations([], { relations: [
    { from: 'Анны', to: 'Борис', label: 'сестра', quote: '' },
    { from: 'Анна', to: 'Анна', label: 'сама' }, { from: 'Анна', to: 'Зевс', label: 'дочь' }, { from: 'Анна', to: 'Борис', label: '' }
  ] }, cards, () => null, newId)
  assert.deepEqual(r.map((x) => [x.from, x.to, x.label]), [['a', 'b', 'сестра']])
})

test('contradictions: only between two statements about the same one, one of them from the book', () => {
  const s = (name: string, quote: string | null) => ({ name, field: 'f', text: 't', source: quote ? { docId: 'a', quote } : null })
  const all = [s('A', 'q1'), s('A', 'q2'), s('B', 'q3'), s('A', null), s('A', null)]
  const read = (a: unknown, b: unknown) => readContradictions({ contradictions: [{ a, b, why: 'w' }] }, all, newId).length
  assert.equal(read(1, 2), 1)
  assert.equal(read(4, 1), 1)
  assert.equal(read(1, 3), 0)
  assert.equal(read(4, 5), 0)
  assert.equal(read(1, 1), 0)
  assert.equal(read(0, 'x'), 0)
  assert.equal(readContradictions({ contradictions: [{ a: 1, b: 2 }, { a: 2, b: 1 }] }, all, newId).length, 1)
  assert.deepEqual(statementGroups(all).map((g) => g.length), [4])
})

test('a canvas in words', () => {
  const look = { fontFamily: '', fontSize: 16, color: 'ink' as const, align: 'left' as const }
  const items = [
    { id: 'f', type: 'frame', x: 0, y: 0, w: 500, h: 500, title: 'Act 1', color: 'gray' },
    { id: 'a', type: 'card', cardId: 'c1', x: 10, y: 10, w: 100, h: 50 },
    { id: 'b', type: 'note', ...look, fill: 'yellow', x: 900, y: 10, w: 100, h: 50, doc: richFromText('One\nTwo') },
    { id: 'l', type: 'link', x: 0, y: 0, w: 0, h: 0, from: { item: 'a' }, to: { item: 'b' }, label: 'fears', color: 'gray', size: 2, dash: false, arrows: 'end', curve: 'curve' }
  ] as CanvasItem[]
  assert.equal(
    canvasToText(items, (id) => (id === 'c1' ? 'Anna' : null)),
    'Group “Act 1”:\n- card: Anna\nOutside groups:\n- text: One / Two\nLinks:\n- Anna -> One: fears'
  )
  const many = Array.from({ length: 400 }, (_, i) => ({ ...items[2], id: `n${i}`, doc: richFromText('z'.repeat(200)) })) as CanvasItem[]
  assert.ok(canvasToText(many, () => null).length < MAX_CANVAS_CHARS + 100)
})

test('cards for the chat stay within their limit and say what was left out', () => {
  const c = { kind: 'character', name: 'Anna', aliases: ['Ann'], fields: [{ label: 'Role', text: 'x'.repeat(9000) }] }
  const text = cardsPart([c, c, c, c, c])
  assert.ok(text.length < MAX_CARDS_CHARS + 500)
  assert.match(text, /2 more cards did not fit/)
  assert.equal(cardsPart([]), '')
})

test('contexts saved before there were cards send them', () => {
  assert.equal(sanitizeChatContext({ works: { a: { mode: 'full' } } }).works.a.cards, true)
  assert.equal(sanitizeChatContext({ works: { a: { cards: false } } }).works.a.cards, false)
})

const found = (id: string, name: string, more: Partial<FoundCard> = {}): FoundCard => ({
  id, kind: 'character', name, aliases: [], facts: [{ id: `f${id}`, field: 'role', text: `about ${id}`, sources: [{ docId: 'a', quote: 'q' }] }], existing: null, chapters: ['a'], minor: false, ...more
})
const names = (cards: FoundCard[]): string[] => cards.map((c) => c.name)

test('one character under different names is one card', () => {
  // The short name first, then the full one; a nickname known from another chapter.
  const [anna, ...rest] = joinByNames([found('1', 'Анна'), found('2', 'Анна Грей', { aliases: ['Нюта'] }), found('3', 'Нюта')], [])
  assert.equal(rest.length, 0)
  assert.equal(anna.name, 'Анна Грей')
  assert.deepEqual([...anna.aliases].sort(), ['Анна', 'Нюта'])
  assert.deepEqual(anna.facts.map((f) => f.id).sort(), ['f1', 'f2', 'f3'])
  assert.deepEqual(names(anna.parts ?? []).sort(), ['Анна', 'Анна Грей', 'Нюта'])
  // The surname of two, a woman and a man, other kinds: apart.
  const apart = [found('1', 'Грей'), found('2', 'Анна Грей'), found('3', 'Борис Грей'), found('4', 'Александр'), found('5', 'Александра'), found('6', 'Анна', { kind: 'place' })]
  assert.equal(joinByNames(apart, []).length, 6)
  // The author's card, under a name the reply gives as another one.
  const own = joinByNames([found('1', 'Капитан', { aliases: ['Борис'] }), found('2', 'Борис', { existing: 'B' })], [card('B', 'Борис'), card('C', 'Глеб')])
  assert.deepEqual(own.map((c) => [c.name, c.existing, c.aliases.join()]), [['Борис', 'B', 'Капитан']])
})

test('what the model finds to be the same is joined, if it makes sense', () => {
  const cards = [found('1', 'Анна Грей'), found('2', 'Капитан'), found('3', 'Глеб', { existing: 'G' }), found('4', 'Борис', { existing: 'B' }), found('5', 'Дом', { kind: 'place' })]
  const own = [card('G', 'Глеб'), card('B', 'Борис'), card('V', 'Вера', { aliases: ['Верочка'] })]
  const same = sameList(cards, own)
  assert.ok(same)
  // The only place has nothing to be compared with; the untouched card of the author is there.
  assert.deepEqual([names(same.found), same.own.map((c) => c.id)], [['Анна Грей', 'Капитан', 'Глеб', 'Борис'], ['V']])
  assert.match(sameRequest(same, () => 'One')[1].content as string, /^1\. \[character\] Анна Грей: about 1; chapters: One\n[\s\S]*\n5\. \[character\] Вера \(Верочка\)$/)
  const join = (...groups: unknown[]): FoundCard[] => joinSame(cards, { same: groups }, same)
  assert.deepEqual(names(join({ cards: [2, 1], name: 'Выдумка' })), ['Анна Грей', 'Глеб', 'Борис', 'Дом'])
  assert.deepEqual(names(join({ cards: [1, 2], name: 'капитан' }))[0], 'Капитан')
  assert.deepEqual(join({ cards: [2, 5] }).find((c) => c.existing === 'V')?.aliases, ['Капитан'])
  // Two cards of the author, one alone, numbers out of nowhere, a card in two groups.
  assert.equal(join({ cards: [3, 4] }, { cards: [1, 1] }, { cards: [1, 77] }, null, { cards: 'x' }).length, 5)
  assert.equal(join({ cards: [1, 2] }, { cards: [2, 3] }).length, 4)
  assert.equal(sameList([found('1', 'Анна', { existing: 'A' })], []), null)
})

test('several relations of two are summed up from proven notes only', () => {
  const cards = [card('a', 'Анна'), card('b', 'Борис'), card('c', 'Вера')]
  const src = (quote: string) => ({ docId: 'a', quote })
  const all = [
    { id: '1', from: 'a', to: 'b', label: 'наставница', source: src('q1') },
    { id: '2', from: 'a', to: 'c', label: 'сестра', source: src('q2') },
    { id: '3', from: 'b', to: 'a', label: 'ученик', source: src('q3') },
    { id: '4', from: 'a', to: 'b', label: 'враг', source: null }
  ]
  const pairs = relationPairs(all)
  assert.deepEqual(pairs.map((l) => l.map((r) => r.id)), [['1', '3']])
  assert.match(relationsSummaryRequest(pairs, cards)[1].content as string, /Pair 1: Анна and Борис\n1\. Анна -> Борис: наставница\n2\. Борис -> Анна: ученик/)
  const read = (...relations: unknown[]) => readRelationsSummary(all, { relations }, pairs, cards, newId).map((r) => [r.from, r.to, r.label, r.source?.quote ?? null, r.mutual ?? false])
  const rest = [['a', 'c', 'сестра', 'q2', false], ['a', 'b', 'враг', null, false]]
  assert.deepEqual(read({ pair: 1, from: 'Борис', label: 'учится у неё', notes: [2] }, { pair: 1, from: 'Борис', label: 'ещё', notes: [2] }), [['b', 'a', 'учится у неё', 'q3', false], ...rest])
  assert.deepEqual(read({ pair: 1, from: 'Анна', label: 'друзья', notes: [1], mutual: true }, { pair: 1, from: 'Борис', label: 'друг', notes: [2] })[0], ['a', 'b', 'друзья', 'q1', true])
  // Without a note, a stranger, another pair: everything stays.
  assert.equal(read({ pair: 1, from: 'Анна', label: 'x', notes: [] }, { pair: 1, from: 'Вера', label: 'x', notes: [1] }, { pair: 9 }, null).length, 4)
})

test('the time left goes down, and is not told when it is a guess', () => {
  const min = 60_000
  const run = { task: 'relations', done: 4, total: 12, phaseAt: 0, doneAt: 4 * min }
  assert.equal(minutesLeft(run, 4 * min), 8)
  assert.equal(minutesLeft(run, 6 * min), 6)
  assert.equal(minutesLeft(run, 13 * min), null)
  assert.equal(minutesLeft({ ...run, done: 2 }, 4 * min), null)
  // One step of the total is no reading.
  assert.equal(minutesLeft({ ...run, task: 'cards' }, 4 * min), 7)
  assert.equal(minutesLeft({ ...run, done: 11, task: 'cards' }, 4 * min), null)
})
