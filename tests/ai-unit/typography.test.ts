import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTypographyConfig, startsSentence, typeset } from '../../src/renderer/src/components/Editor/typography'
import { asWritten, findAll } from '../../src/shared/document-text'

test('where a sentence starts', () => {
  const yes = ['', '— ', '«', 'End. ', 'End! ', 'End? ', '“Yes.” ', '„Ja.“ ', 'Он. — ', '— Да! ', '(Why.) ']
  const no = ['a ', '“Really?” ', '“Stop!” ', '«Да?» ', '(what?) ', 'Куда? — ', 'usw. ', 'np. ', 'Mme. ', 'Inc. ', 'U.S. ', 'т. е. ', 'He paused . . . ', '. . . ', 'А. ', 'wait… ']
  for (const s of yes) assert.equal(startsSentence(s, 'en'), true, s)
  for (const s of no) assert.equal(startsSentence(s, 'en'), false, s)
  assert.equal(startsSentence('— Oui ? ', 'fr'), false)
  assert.equal(startsSentence('Oui ? ', 'fr'), true)
})

test('a replacement gets the signs of the text', () => {
  const as = (quotes: 'auto' | 'off', language: 'en' | 'ru') =>
    setTypographyConfig({ quotes, dashes: true, ellipsis: true, capitalizeSentences: true }, language)
  as('auto', 'en')
  assert.equal(typeset("Mia's", 'It was '), 'Mia’s')
  assert.equal(typeset('"Hi..." she -- no', ''), '“Hi…” she — no')
  assert.equal(typeset('"', 'said'), '”')
  assert.equal(typeset('"да"', ''), '«да»')
  as('off', 'en')
  assert.equal(typeset('"Mia\'s"', ''), '"Mia\'s"')
})

test('plain signs find the typographic ones, not the other way round', () => {
  const text = '“Hi” she — he, Mr.\u00a0Smith-Jones, wait…'
  const at = (query: string): number[] => findAll(text, asWritten(query, text), false)
  assert.deepEqual(at('"Hi"'), [0])
  assert.deepEqual(at('she - he'), [5])
  assert.deepEqual(at('mr. smith'), [15])
  assert.equal(at('wait...').length, 1)
  assert.equal(at('-').length, 2)
  assert.equal(at('—').length, 1)
  assert.equal(at('”').length, 1)
})
