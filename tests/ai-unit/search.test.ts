import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findAll } from '../../src/shared/document-text'

test('"е" finds "ё" too, "ё" only itself, and exactly means as typed', () => {
  const text = 'Ещё еще ЕЩЁ'
  assert.deepEqual(findAll(text, 'еще', false), [0, 4, 8])
  assert.deepEqual(findAll(text, 'ещё', false), [0, 8])
  assert.deepEqual(findAll(text, 'еще', true), [4])
  assert.deepEqual(findAll(text, 'Ещё', true), [0])
  // A place that does not fit must not hide the next one, which begins inside it.
  assert.deepEqual(findAll('ееё', 'её', false), [1])
  assert.deepEqual(findAll('й и', 'и', false), [2])
  assert.deepEqual(findAll('ааа', 'аа', false), [0])
  assert.deepEqual(findAll('а', '', false), [])
})
