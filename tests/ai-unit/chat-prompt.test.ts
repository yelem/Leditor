import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CHAT_ROLE,
  MAX_CHAPTER_CHARS,
  currentChapterPart,
  fullChaptersPart,
  instructionsPart,
  summariesPart
} from '../../src/shared/chat-prompt'

test('the role tells the model not to invent facts of the book', () => {
  assert.match(CHAT_ROLE, /not in the attached material and do not guess/)
})

test('instructions: only the filled ones, the work after the general', () => {
  assert.equal(instructionsPart(' ', '', 'Book'), '')
  assert.doesNotMatch(instructionsPart('Be brief.', '', 'Book'), /Book/)
  assert.match(instructionsPart('Be brief.', 'First person.', 'Book'), /Be brief\.[^]*“Book”[^]*precedence[^]*First person\.$/)
})

test('a cut chapter says that it is cut; a whole one does not', () => {
  assert.equal(currentChapterPart('A', 'text'), '[Current chapter: A]\ntext')
  const long = fullChaptersPart([{ title: 'B', path: 'Part 1', text: 'x'.repeat(MAX_CHAPTER_CHARS + 1) }])
  assert.match(long, /^\[Other chapter: Part 1 \/ B\]/)
  assert.match(long, /the rest of it is not attached/)
  assert.match(currentChapterPart('A', ''), /this chapter is empty/)
})

test('summaries are marked as incomplete, chapters without one are listed', () => {
  const part = summariesPart([
    { title: 'A', path: '', summary: 'Hero leaves.' },
    { title: 'B', path: 'Part 1', summary: undefined }
  ])
  assert.match(part, /details are left out/)
  assert.match(part, /- A: Hero leaves\./)
  assert.match(part, /only their titles, not their content\]\n- Part 1 \/ B$/)
  assert.doesNotMatch(summariesPart([{ title: 'A', path: '', summary: 'S' }]), /without a summary/)
  assert.equal(summariesPart([]), '')
})
