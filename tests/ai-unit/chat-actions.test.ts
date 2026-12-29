import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { StoryCard } from '../../src/shared/card-types'
import {
  actionsPart,
  addToCard,
  cardAdditions,
  cardFields,
  findChapter,
  splitReply
} from '../../src/shared/chat-actions'
import { NO_EDIT, locateEdits, trimSame } from '../../src/shared/edit-locate'

const block = (json: string, lang = 'leditor'): string => `\`\`\`${lang}\n${json}\n\`\`\``
const EDIT = '{"do":"edit","edits":[{"original":"a","suggestion":"b","reason":"r"}]}'
const FIELDS = {
  character: [{ id: 'role', label: 'Роль' }, { id: 'notes', label: 'Заметки' }],
  place: [{ id: 'notes', label: 'Заметки' }],
  item: [],
  event: []
}

test('a reply is taken apart into its text and actions', () => {
  const r = splitReply(`Here.\n\n${block(EDIT)}\nBye`, true)
  assert.equal(r.text, 'Here.\n\nBye')
  assert.deepEqual(r.actions, [{ do: 'edit', edits: [{ original: 'a', suggestion: 'b', reason: 'r' }] }])
  assert.deepEqual(splitReply('Just `text`.', true), { text: 'Just `text`.', actions: [], writing: false })
  const code = 'See:\n```js\nlet a = {}\n```'
  assert.deepEqual(splitReply(code, true), { text: code, actions: [], writing: false })
  assert.deepEqual(splitReply(block('{"do":"proofread"}', 'json'), true).actions, [{ do: 'proofread' }])
  assert.deepEqual(splitReply('```leditor\n{"do":"proofread"}```', true).actions, [{ do: 'proofread' }])
})

test('a block never shows while the reply is being written, and the text only grows', () => {
  const whole = `One **two**.\n\n${block(EDIT)}\n\nThree.\n\`\`\`js\nx\n\`\`\`\nEnd`
  let before = ''
  for (let i = 0; i <= whole.length; i++) {
    const { text } = splitReply(whole.slice(0, i), false)
    assert.ok(!/leditor|"do"/.test(text), text)
    assert.ok(text.trimEnd().startsWith(before.trimEnd()), JSON.stringify([before, text]))
    before = text
  }
  assert.equal(splitReply('A\n```leditor\n{"do', false).writing, true)
  assert.equal(splitReply('A\n```js\nx', false).writing, false)
})

test('an action without its fence is an action too', () => {
  assert.deepEqual(splitReply(`Ok.\n${EDIT}`, true).actions.map((a) => a.do), ['edit'])
  const long = 'Ok.\n{"do": "card",\n "kind": "place",\n "name": "Inn"}\nBye'
  assert.deepEqual(splitReply(long, true).actions.map((a) => a.do), ['card'])
  assert.equal(splitReply(long, true).text, 'Ok.\nBye')
  for (let i = 0; i < long.length; i++) assert.doesNotMatch(splitReply(long.slice(0, i), false).text, /[{"]/)
  assert.equal(splitReply('{ not json }', true).text, '{ not json }')
})

test('JSON with small faults is read, one beyond repair is said to be broken', () => {
  const one = (json: string): unknown => splitReply(block(json), true).actions[0]
  assert.deepEqual(one('{"do":"card","kind":"place","name":"Inn","fields":{"notes":"a\nb",},}'), {
    do: 'card', kind: 'place', name: 'Inn', aliases: [], fields: { notes: 'a\nb' }
  })
  assert.deepEqual(one('{"do":"edit","edits":[{"original":"a","suggestion":"b"},{"original":"c "d"","sugg'), {
    do: 'edit', edits: [{ original: 'a', suggestion: 'b', reason: '' }]
  })
  assert.deepEqual(one('{"do":"ed'), { do: 'broken' })
  assert.deepEqual(one('{"do":"delete"}'), { do: 'broken' })
  assert.deepEqual(one('{"do":"proofread"}}'), { do: 'proofread' })
  for (const nothing of ['{}', '{"do":"none"}', '{"do":"…"}', '{"do":"card"}']) assert.equal(one(nothing), undefined)
  assert.deepEqual(splitReply('```leditor\n{"do":"export","format":"EPUB"', true).actions, [{ do: 'broken' }])
  assert.deepEqual(one('{"do":"export","format":"EPUB"}'), { do: 'export', format: 'epub', chapter: '' })
  assert.deepEqual(one('{"do":"export","format":"pdf"}'), { do: 'export', format: null, chapter: '' })
})

test('edits: those that change nothing are dropped, several blocks are one set', () => {
  assert.deepEqual(splitReply(block('{"do":"edit","edits":[{"original":"a","suggestion":"a"}]}'), true).actions, [])
  const two = splitReply(`${block(EDIT)}\n${block('{"do":"proofread"}')}\n${block(EDIT)}`, true).actions
  assert.deepEqual(two.map((a) => a.do), ['edit', 'proofread'])
  assert.equal(two[0].do === 'edit' && two[0].edits.length, 2)
  const card = block('{"do":"card","name":"A"}')
  assert.equal(splitReply(`${card}\n${card}`, true).actions.length, 1)
})

test('only what is possible is offered to the model', () => {
  const offer = (chapter: string | null, hasText: boolean): string => actionsPart({ chapter, hasText, fields: FIELDS })
  assert.match(offer('One', true), /"do":"edit"[^]*"do":"card"[^]*"do":"export"/)
  assert.doesNotMatch(offer('One', false), /"do":"edit"/)
  assert.match(offer('One', false), /"do":"proofread"/)
  assert.doesNotMatch(offer(null, false), /proofread|"do":"edit"/)
  assert.match(offer(null, false), /character \("role": Роль/)
})

test('a card: fields by id, by name, and unknown ones into the notes', () => {
  assert.deepEqual(cardFields({ role: 'x', заметки: 'y', Age: '30' }, FIELDS.character), { role: 'x', notes: 'y\nAge: 30' })
  assert.deepEqual(cardFields({ role: 'x' }, []), {})
})

test('adding to a card keeps what the author wrote', () => {
  const card: StoryCard = {
    id: 'c', kind: 'character', name: 'Anna Gray', aliases: ['Ann'], workId: '', image: null, fields: { role: 'Captain' }, sources: []
  }
  const more = cardAdditions(card, { name: 'Anna', aliases: ['ANN', 'Grey'] }, { role: 'captain', notes: 'Tall' })
  assert.deepEqual(more, { aliases: ['Anna', 'Grey'], fields: { notes: 'Tall' } })
  const next = addToCard(card, { aliases: [], fields: { role: 'Pilot' } })
  assert.equal(next.fields.role, 'Captain\nPilot')
  assert.equal(card.fields.role, 'Captain')
})

test('a chapter by its title', () => {
  const docs = ['Глава 1. Дом', 'Глава 12', 'Пролог'].map((title) => ({ title }))
  assert.equal(findChapter(docs, 'глава 1')?.title, 'Глава 1. Дом')
  assert.equal(findChapter(docs, 'пролог')?.title, 'Пролог')
  assert.equal(findChapter(docs, 'Глава'), null)
  assert.equal(findChapter(docs, ''), null)
})

const edit = (original: string, suggestion: string): { original: string; suggestion: string; reason: string } => ({
  original, suggestion, reason: ''
})

test('places of edits: loose quotes, whole words first, each its own', () => {
  const text = 'Который кот? «Кот» и кот.'
  const at = (o: string, s = 'X'): number | undefined => locateEdits(text, [edit(o, s)]).found[0]?.from
  assert.equal(at('кот'), 8)
  assert.equal(at('"Кот"'), 13)
  assert.equal(at(' и кот \n'.trimEnd() + '\n'), 18 + 1)
  assert.equal(locateEdits(text, [edit('кот', 'X'), edit('кот', 'Y')]).found[1].from, 21)
  assert.deepEqual(locateEdits(text, [edit('пёс', 'X')]), { found: [], missed: 1 })
  assert.deepEqual(locateEdits(text, [edit('кот', 'кот')]), { found: [], missed: 0 })
})

test('an edit does not cross the end of a paragraph or a pending edit', () => {
  assert.equal(locateEdits(`one.${NO_EDIT}Two`, [edit('one.Two', 'X'), edit('one. Two', 'X')]).missed, 2)
})

test('of a long quote only the changed words are struck through', () => {
  const a = 'Он медленно пошол по длинной улице к старому дому.'
  const cut = trimSame(a, a.replace('пошол', 'пошёл'))
  assert.equal(a.slice(cut.start, cut.end), 'пошол')
  assert.equal(cut.suggestion, 'пошёл')
  assert.deepEqual(trimSame('a b', 'a c'), { start: 0, end: 3, suggestion: 'a c' })
  const back = (s: string): void => {
    const c = trimSame(a, s)
    assert.equal(a.slice(0, c.start) + c.suggestion + a.slice(c.end), s)
  }
  for (const s of ['', a + ' Да.', 'Да. ' + a, a.replace('медленно ', ''), a.replace('по ', 'по по '), 'x']) back(s)
})
