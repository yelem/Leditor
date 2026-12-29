import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Schema } from '@tiptap/pm/model'
import { replaceIn } from '../../src/renderer/src/components/Combined/find-text'
import { computeMatches as matchesIn } from '../../src/renderer/src/components/Editor/search-extension'

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { content: '(text | br)*' },
    br: { inline: true, group: 'inline' },
    text: {}
  },
  marks: { bold: {} }
})
const bold = [schema.mark('bold')]
const p = (...content: Parameters<typeof schema.text>[]) =>
  schema.node('paragraph', null, content.map((c) => schema.text(...c)))

test('matches: over a change of formatting, not over the end of a paragraph', () => {
  const doc = schema.node('doc', null, [p(['Кот и к'], ['от', bold]), p(['к']), p(['от и КОТ'])])
  assert.deepEqual(
    matchesIn(doc, 'кот', false).map((m) => m.at),
    [0, 6, 15]
  )
  assert.equal(matchesIn(doc, 'КОТ', true).length, 1)
  assert.equal(matchesIn(doc, '', false).length, 0)
  const broken = schema.node('doc', null, [schema.node('paragraph', null, [schema.text('к'), schema.node('br'), schema.text('от')])])
  assert.equal(matchesIn(broken, 'кот', false).length, 0)
})

test('replacing: all matches, longer and empty text, formatting and paragraphs kept', () => {
  const doc = schema.node('doc', null, [p(['Кот и '], ['кот', bold], ['.']), p(['кот'])])
  const longer = replaceIn(doc, matchesIn(doc, 'кот', false), 'котёнок')
  assert.equal(longer.textBetween(0, longer.content.size, '|'), 'котёнок и котёнок.|котёнок')
  assert.deepEqual(longer.child(0).child(1).marks.map((m) => m.type.name), ['bold'])
  const none = replaceIn(doc, matchesIn(doc, 'кот', false), '')
  assert.equal(none.textBetween(0, none.content.size, '|'), ' и .|')
  assert.equal(none.childCount, 2)
  assert.equal(doc.textContent, 'Кот и кот.кот')
})

test('matches: a curly apostrophe, the Turkish capital, places after another paragraph', () => {
  const doc = schema.node('doc', null, [p(['İstanbul, don’t.']), p(['It isn’t']), p(['ISTANBUL'])])
  assert.deepEqual(matchesIn(doc, 'istanbul', false).map((m) => m.at), [0, 24])
  const [match] = matchesIn(doc, "isn't", true)
  assert.equal(doc.textBetween(match.from, match.to), 'isn’t')
  assert.equal(match.at, 19)
})
