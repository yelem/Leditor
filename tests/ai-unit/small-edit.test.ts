import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changedWords, isSmallEdit } from '../../src/shared/small-edit'

const small = (original: string, suggestion: string): boolean => isSmallEdit({ original, suggestion })

test('corrections pass', () => {
  assert.ok(small('He had recieved every one of her letters', 'He had received every one of her letters'))
  assert.ok(small('Он - врач', 'Он — врач'))
  assert.ok(small('Папа читал', 'Папа читал,'))
  assert.ok(small('She was was tired', 'She was tired'))
  assert.ok(small('кот', 'кошка'))
  assert.ok(small('Он одел пальто и вышел с дома на улицу', 'Он надел пальто и вышел из дома на улицу'))
  assert.ok(small('which she had not believed then', 'and she had not believed it then'))
  assert.ok(small('彼は学校え行った', '彼は学校へ行った'))
  // Every word of a sentence mended is still the same sentence.
  assert.ok(small('Превет как дила у тибя сиводня', 'Привет, как дела у тебя сегодня'))
})

test('a text written anew does not', () => {
  assert.ok(!small('Папа читал газету', 'Отец, вздыхая, листал свежие новости'))
  assert.ok(!small('The rain fell. She waited.', 'Rain hammered the slates while she stood there, waiting, counting every breath.'))
  assert.ok(!small('She walked home slowly through the quiet streets, thinking of her brother.', 'She went.'))
  assert.ok(!small('他很累，慢慢地走回家。', '疲惫不堪的他拖着沉重的脚步，在夜色中缓缓踏上归途。'))
  const long = Array.from({ length: 200 }, (_, i) => `word${i}x`).join(' ')
  assert.ok(small(long, long.replace('word7x', 'other')))
  assert.ok(!small(long, Array.from({ length: 200 }, () => 'new').join(' ')))
})

test('a very long passage is judged without a long wait', () => {
  const long = 'слово другое '.repeat(3000)
  assert.equal(changedWords(long, `${long}!`), 0)
  assert.ok(!small(long, `новое ${long}`))
})
