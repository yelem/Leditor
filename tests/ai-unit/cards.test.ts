import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  type StoryCard,
  cardInWork,
  defaultCards,
  findCardByName,
  foldText,
  nameInText,
  rehomeCards,
  sanitizeCards,
  workOf
} from '@shared/card-types'
import type { TreeNode } from '@shared/project-types'

const card = (id: string, name: string, more: Partial<StoryCard> = {}): StoryCard => ({
  id, kind: 'character', name, aliases: [], workId: null, image: null, fields: {}, sources: [], ...more
})
const folder = (id: string, ...children: TreeNode[]): TreeNode => ({ id, type: 'folder', title: id, children })
const doc = (id: string): TreeNode => ({ id, type: 'document', title: id, children: [] })

test('names are found in their case forms, as whole words', () => {
  const text = foldText('Утром Анны не было. Пётр Ильич встретил «Марию» у реки.')
  assert.equal(nameInText('Анна', text), true)
  assert.equal(nameInText('Петр Ильич', text), true)
  assert.equal(nameInText('Мария', text), true)
  assert.equal(nameInText('Ильич Пётр', text), false)
  assert.equal(nameInText('Рек', foldText('рекомендация')), false)
  assert.equal(nameInText('Ann', foldText('Anna came')), false)
  assert.equal(nameInText('Ann', foldText('Then Ann came')), true)
  assert.equal(nameInText('  ', text), false)
})

test('a selected name leads to its card, also in another case or by an alias', () => {
  const cards = [card('1', 'Анна'), card('2', 'Пётр Ильич', { aliases: ['Петя'] })]
  assert.equal(findCardByName(cards, 'Анной')?.id, '1')
  assert.equal(findCardByName(cards, 'петя')?.id, '2')
  assert.equal(findCardByName(cards, 'Анна сказала Петру, что уходит')?.id, undefined)
  assert.equal(findCardByName(cards, 'Борис'), null)
})

test('a card is of the work that holds its folder, wherever that was moved', () => {
  const tree = [folder('book1', doc('a')), folder('series', folder('book2', doc('b'))), doc('loose')]
  assert.equal(workOf(tree, 'b'), 'series')
  assert.equal(workOf(tree, 'loose'), '')
  assert.equal(cardInWork({ workId: 'book2' }, 'series', tree, []), true)
  assert.equal(cardInWork({ workId: 'book2' }, 'book1', tree, []), false)
  assert.equal(cardInWork({ workId: null }, 'book1', tree, []), true)
  assert.equal(cardInWork({ workId: '' }, '', tree, []), true)
  assert.equal(cardInWork({ workId: '' }, 'book1', tree, []), false)
  // Its folder is in the trash: hidden with it. Gone for good: not lost.
  assert.equal(cardInWork({ workId: 'old' }, 'book1', tree, [{ node: folder('old') }]), false)
  assert.equal(cardInWork({ workId: 'old' }, 'book1', tree, []), true)
})

test('stored cards are read safely', () => {
  assert.deepEqual(sanitizeCards(null), defaultCards())
  const read = sanitizeCards({
    kinds: { character: { color: 'red', fields: [{ id: 'role' }, { id: 'toString', label: 'x' }, { id: 'f1', label: 'Voice' }, { id: 'nolabel' }] } },
    cards: [
      card('1', 'A', { fields: { role: 'r', constructor: 'x' } as Record<string, string>, image: 'http://x/a.png' }),
      { id: '1', name: 'twin' },
      { id: '2', kind: 'alien', name: 5, sources: [{ field: 'role', docId: 'd', quote: 'q' }, { field: 'role', docId: '../d', quote: 'q' }] },
      'junk'
    ]
  })
  assert.deepEqual(read.kinds.character, { color: 'red', fields: [{ id: 'role' }, { id: 'f1', label: 'Voice' }, { id: 'nolabel' }] })
  assert.deepEqual(read.kinds.place, defaultCards().kinds.place)
  assert.deepEqual(read.cards.map((c) => c.id), ['1', '2'])
  assert.deepEqual(read.cards[0].fields, { role: 'r' })
  assert.equal(read.cards[0].image, null)
  assert.equal(read.cards[1].kind, 'character')
  assert.equal(read.cards[1].sources.length, 1)
})

test('a short name is not found in words that only begin like it', () => {
  for (const [name, text] of [['Аня', 'ангел и анис'], ['Аня', 'Анна пришла'], ['Рон', 'ронял слова'], ['Лев', 'левее дома'], ['Том', 'томится'], ['Лев', 'левой рукой'], ['Мария', 'маринад']]) {
    assert.equal(nameInText(name, foldText(text)), false, `${name} in ${text}`)
  }
  for (const [name, text] of [['Аня', 'с Аней'], ['Пётр', 'к Пётру'], ['Борис', 'Борисом'], ['Белый', 'Белого'], ['Мария', 'Марию'], ['Дмитрий', 'Дмитрием'], ['Анна', 'Анной'], ['Андрій', 'Андрієм']]) {
    assert.equal(nameInText(name, foldText(text)), true, `${name} in ${text}`)
  }
})

test('cards go with their book when it leaves the folder they were made in', () => {
  const book = folder('book', doc('one'), { id: 'map', type: 'canvas', title: 'map', children: [] })
  const before = [folder('drafts', book, doc('idea'))]
  const after = [folder('drafts', doc('idea')), book]
  const from = (docId: string): Partial<StoryCard> => ({ workId: 'drafts', sources: [{ field: 'notes', docId, quote: 'q' }] })
  const cards = [
    card('quoted', 'A', from('one')),
    card('placed', 'B', { workId: 'drafts' }),
    card('other', 'C', from('idea')),
    card('both', 'D', { workId: 'drafts', sources: [...(from('one').sources ?? []), ...(from('idea').sources ?? [])] }),
    card('nowhere', 'E', { workId: 'drafts' }),
    card('every', 'F', { ...from('one'), workId: null }),
    card('chosen', 'G', { ...from('idea'), workId: 'book' })
  ]
  const places = { map: ['placed'] }
  const homes = (list: StoryCard[]): unknown[] => list.map((c) => c.workId)
  const moved = rehomeCards(cards, after, places, before)
  assert.deepEqual(homes(moved), ['book', 'book', 'drafts', 'drafts', 'drafts', null, 'book'])
  assert.equal(cardInWork(moved[0], 'book', after, []), true)
  // Put right afterwards, without the tree as it was.
  assert.deepEqual(homes(rehomeCards(cards.slice(0, 5), after, places)), ['book', 'book', 'drafts', 'drafts', 'drafts'])
  // Nothing to change: the same list.
  assert.equal(rehomeCards(moved, after, places, after), moved)
  assert.equal(rehomeCards(cards, before, places, before), cards)
  // Chapters that were outside folders and are put into one, and back.
  const loose = [card('l', 'H', { ...from('one'), workId: '' })]
  const inside = rehomeCards(loose, [folder('book', doc('one'))], {}, [doc('one'), folder('book')])
  assert.deepEqual(homes(inside), ['book'])
  assert.deepEqual(homes(rehomeCards(inside, [doc('one'), folder('book')], {}, [folder('book', doc('one'))])), [''])
})

test('a file of an older version is marked as unchecked', () => {
  assert.equal(sanitizeCards({ cards: [] }).homesChecked, undefined)
  assert.equal(sanitizeCards(defaultCards()).homesChecked, true)
})

test('a surname alone stands for its only owner', () => {
  const boris = card('b', 'Борис Волков')
  assert.equal(findCardByName([boris, card('a', 'Анна Грей')], 'Волкова'), boris)
  assert.equal(findCardByName([boris, card('c', 'Иван Волков')], 'Волков'), null)
  assert.equal(findCardByName([boris], 'Ян Волков'), null)
})

test('a field without a name keeps its place, and removed built-in ones stay removed', () => {
  const fields = [{ id: 'role' }, { id: 'appearance' }, { id: 'personality' }, { id: 'goal' }, { id: 'background' }, { id: 'notes' }, { id: 'own-1', label: ' ' }]
  const { kinds } = sanitizeCards({ kinds: { character: { color: 'red', fields } } })
  assert.deepEqual(kinds.character.fields.map((f) => f.id), fields.map((f) => f.id))
  const six = sanitizeCards({ kinds: { character: { color: 'red', fields: fields.slice(0, 6) } } })
  assert.equal(six.kinds.character.fields.length, 6)
})
