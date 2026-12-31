import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findSpaces } from '../../src/shared/spaces'
import { NO_EDIT, locateEdits } from '../../src/shared/edit-locate'
import { splitReply } from '../../src/shared/chat-actions'
import { closeMarks } from '../../src/renderer/src/components/ChatPanel/reply-text'

const mend = (text: string, missing = false): string => {
  let out = text
  for (const e of findSpaces(text, missing).reverse()) out = out.slice(0, e.from) + e.suggestion + out.slice(e.to)
  return out
}

test('extra spaces: double, before a comma, at the end of a paragraph', () => {
  assert.equal(mend('могут быть  небольшие  \nконец. \nещё , раз .'), 'могут быть небольшие\nконец.\nещё, раз.')
  assert.equal(mend('a \u00a0 b'), 'a b')
})

test('spaces that are meant stay', () => {
  for (const s of ['  отступ', 'один\n   \nдва', 'около .5', 'он ...но', 'Quoi ?', 'нет — да', `слово ${NO_EDIT} и`]) assert.equal(mend(s, true), s)
})

test('missing spaces only on request, and not in numbers or abbreviations', () => {
  assert.equal(mend('раз,два.Три'), 'раз,два.Три')
  assert.equal(mend('раз,два.Три', true), 'раз, два. Три')
  for (const s of ['3,5', 'т.е.', 'U.S.', 'и т.д.', 'leditor.app', '你好，世界']) assert.equal(mend(s, true), s)
})

const edit = (original: string, suggestion: string, within?: [number, number]) => ({ original, suggestion, reason: '', within })
const placed = (text: string, ...edits: ReturnType<typeof edit>[]): string => {
  const { found, missed } = locateEdits(text, edits)
  let out = text
  for (const l of found.sort((a, b) => b.from - a.from)) out = out.slice(0, l.from) + l.suggestion + out.slice(l.to)
  return `${out}|${missed}`
}

test('an edit goes to the part of the text it was found in', () => {
  assert.equal(placed('он шол. он шол.', edit('шол', 'шёл', [8, 15])), 'он шол. он шёл.|0')
  assert.equal(placed('а б, а б, а б', edit('б', 'в', [5, 13]), edit('а', 'о', [5, 13])), 'а б, а в, о б|0')
  // The text has changed since: found all the same.
  assert.equal(placed('он шол.', edit('шол', 'шёл', [50, 60])), 'он шёл.|0')
})

test('a quote with one space finds the place with two', () => {
  assert.equal(placed('на  белку мущина', edit('белку мущина', 'белку мужчина')), 'на  белку мужчина|0')
  assert.equal(placed('кинул  взгляд', edit('кинул взгляд', 'бросил взгляд')), 'бросил взгляд|0')
  assert.equal(placed('кинул  взгляд', edit('нет такого', 'есть')), 'кинул  взгляд|1')
})

test('a quote with one space is found in its own part before another place', () => {
  assert.equal(placed('на белку. на  белку.', edit('на белку', 'на бочку', [10, 20])), 'на белку. на бочку.|0')
})

test('a spaced ellipsis and names with a full stop are left alone', () => {
  for (const s of ['He paused . . . then left.', '“I . . .” she said', 'Нет . . . да', 'www.Site.Com', 'Booking.Com', 'iPhone.App', 'book.Docx', 'WordPress.Org']) {
    assert.equal(mend(s, true), s)
  }
  assert.equal(mend('the end.It was .', true), 'the end. It was.')
})

test('extra spaces are asked for by name, or by edits that only take them out', () => {
  const reply = (json: string) => splitReply('Вот.\n```leditor\n' + json + '\n```', true).actions
  assert.deepEqual(reply('{"do":"spaces"}'), [{ do: 'edit', edits: [], spaces: true }])
  assert.deepEqual(reply('{"do":"edit","edits":[{"original":"важно! ","suggestion":"важно!"}]}'), [{ do: 'edit', edits: [], spaces: true }])
  const both = splitReply('```leditor\n{"do":"spaces"}\n```\n```leditor\n{"do":"edit","edits":[{"original":"сдесь","suggestion":"здесь"}]}\n```', true).actions
  assert.deepEqual(both, [{ do: 'edit', edits: [{ original: 'сдесь', suggestion: 'здесь', reason: '' }], spaces: true }])
})

test('a table being written shows whole rows only', () => {
  assert.equal(closeMarks('Вот:\n| Имя | Воз'), 'Вот:')
  assert.equal(closeMarks('| Имя | Возраст |\n|---|'), '')
  assert.equal(closeMarks('| Имя | Возраст |\n|---|---|'), '| Имя | Возраст |\n|---|---|')
  assert.equal(closeMarks('| Имя | Возраст |\n|---|---|\n| Олег | 1'), '| Имя | Возраст |\n|---|---|')
  assert.equal(closeMarks('| Имя | Возраст |\n'), '')
  assert.equal(closeMarks('| Имя | Возраст |\n|---|---|\n| Олег | '), '| Имя | Возраст |\n|---|---|')
  assert.equal(closeMarks('| не таблица\n| совсем'), '| не таблица\n| совсем')
})
