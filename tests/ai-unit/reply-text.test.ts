import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advance, closeMarks, splitBlocks, wholeWords } from '../../src/renderer/src/components/ChatPanel/reply-text'

test('a reply catches up with what has arrived, and ends', () => {
  let shown = 0
  let seconds = 0
  while (shown < 3000 && seconds < 10) {
    shown = advance(shown, 3000, 1 / 60, false)
    seconds += 1 / 60
  }
  assert.equal(shown, 3000)
  assert.ok(seconds > 0.5 && seconds < 4, `${seconds} s`)
  assert.equal(advance(9.9, 10, 1, true), 10)
})

test('words come whole', () => {
  assert.equal(wholeWords('one two three', 5, false), 'one ')
  assert.equal(wholeWords('one two three', 7, false), 'one two')
  assert.equal(wholeWords('one two', 7, false), 'one ', 'the last word may go on')
  assert.equal(wholeWords('one two', 7, true), 'one two')
  const ja = 'あ'.repeat(40)
  assert.equal(wholeWords(ja, 30, false).length, 30, 'no spaces: not held back')
})

test('blocks are cut between paragraphs, not inside lists and code', () => {
  assert.deepEqual(splitBlocks('a\n\nb\nc'), ['a\n', 'b\nc'])
  assert.equal(splitBlocks('1. a\n\n2. b\n\n   more').length, 1)
  assert.equal(splitBlocks('```\na\n\nb\n```').length, 1)
  assert.deepEqual(splitBlocks('\n\n'), [])
})

test('open marks are closed', () => {
  assert.equal(closeMarks('a **bold'), 'a **bold**')
  assert.equal(closeMarks('a **bold '), 'a **bold**')
  assert.equal(closeMarks('a **bold*'), 'a **bold**')
  assert.equal(closeMarks('a **'), 'a')
  assert.equal(closeMarks('a *it'), 'a *it*')
  assert.equal(closeMarks('**a *b'), '**a *b***')
  assert.equal(closeMarks('a `co'), 'a `co`')
  assert.equal(closeMarks('* item'), '* item')
  assert.equal(closeMarks('done **b** and *i*'), 'done **b** and *i*')
  assert.equal(closeMarks('Text\n-'), 'Text\n'.trimEnd())
  assert.equal(closeMarks('```\na * b'), '```\na * b')
})
