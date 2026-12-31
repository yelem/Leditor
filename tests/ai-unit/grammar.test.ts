import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isNoErrorReason, isRealEdit, sameFragment } from '../../src/shared/grammar-filter'
import {
  type ChatOptions,
  BaseProvider,
  parseConfirmedIds,
  parseGrammar
} from '../../src/main/services/ai-base'
import type { AiChatMessage, AiModelInfo } from '../../src/shared/ai-types'
import { normalizeAi } from '../../src/main/services/settings'

test('no-op edits are not real edits', () => {
  assert.equal(isRealEdit({ original: 'Он пришёл домой.', suggestion: 'Он пришёл домой.', reason: '' }), false)
  assert.equal(isRealEdit({ original: 'Он пришёл ', suggestion: 'Он пришёл', reason: 'пробел' }), false)
  assert.equal(isRealEdit({ original: 'Он пришёл', suggestion: 'Он  пришёл', reason: 'пробел' }), false)
  assert.equal(isRealEdit({ original: 'Так...', suggestion: 'Так…', reason: '' }), false)
  assert.equal(isRealEdit({ original: '', suggestion: 'x', reason: '' }), false)
})

test('an edit whose reason says there is no error is dropped', () => {
  for (const reason of [
    'Ошибки нет',
    'ошибок нет',
    'Нет ошибок.',
    'Без ошибок',
    'Всё верно',
    'Написано правильно',
    'Помилки немає',
    'No error',
    'Already correct',
    'correct as is'
  ]) {
    assert.equal(isNoErrorReason(reason), true, reason)
    assert.equal(isRealEdit({ original: 'сдесь', suggestion: 'здесь', reason }), false, reason)
  }
})

test('real corrections survive, including dash and quote fixes', () => {
  for (const reason of ['неверно согласовано', 'некорректная пунктуация', 'неправильно', 'incorrect tense', 'опечатка']) {
    assert.equal(isNoErrorReason(reason), false, reason)
  }
  assert.equal(isRealEdit({ original: 'сдесь', suggestion: 'здесь', reason: 'опечатка' }), true)
  assert.equal(isRealEdit({ original: 'Он - врач', suggestion: 'Он — врач', reason: 'тире' }), true)
  assert.equal(isRealEdit({ original: '"Да"', suggestion: '«Да»', reason: 'кавычки' }), true)
  assert.equal(sameFragment('a - b', 'a — b'), false)
})

test('parseGrammar drops "no error" entries the model listed', () => {
  const raw = JSON.stringify([
    { original: 'Он пришёл.', suggestion: 'Он пришёл.', reason: 'Ошибки нет' },
    { original: 'сдесь', suggestion: 'здесь', reason: 'опечатка' },
    { original: 'Я дома.', suggestion: 'Я дома.', reason: 'Ошибок нет' }
  ])
  assert.deepEqual(parseGrammar(raw), [{ original: 'сдесь', suggestion: 'здесь', reason: 'опечатка' }])
})

test('parseGrammar returns nothing when every entry is a no-op (no fallback to other arrays)', () => {
  const raw =
    'Thinking [about it]. ' +
    JSON.stringify([
      { original: 'A.', suggestion: 'A.', reason: 'no error' },
      { original: 'B.', suggestion: 'B.', reason: 'no error' }
    ])
  assert.deepEqual(parseGrammar(raw), [])
})

test('a space taken out between words is a real edit', () => {
  assert.equal(isRealEdit({ original: 'Он  пришёл', suggestion: 'Он пришёл', reason: 'лишний пробел' }), true)
})

test('parseConfirmedIds', () => {
  assert.deepEqual([...(parseConfirmedIds('ok: [0, 2]') ?? [])], [0, 2])
  assert.deepEqual([...(parseConfirmedIds('[]') ?? [])], [])
  assert.equal(parseConfirmedIds('nothing here'), null)
})

/** Provider whose chat answers from a script and records requests. */
class ScriptedProvider extends BaseProvider {
  calls: Array<{ messages: AiChatMessage[]; opts?: ChatOptions }> = []
  constructor(private readonly replies: Array<(m: AiChatMessage[]) => string>) {
    super()
  }
  async chat(messages: AiChatMessage[], opts?: ChatOptions): Promise<string> {
    this.calls.push({ messages, opts })
    const next = this.replies.shift()
    if (!next) throw new Error('unexpected request')
    return next(messages)
  }
  async listModels(): Promise<AiModelInfo[]> {
    return []
  }
}

const candidates = JSON.stringify([
  { original: 'сдесь', suggestion: 'здесь', reason: 'опечатка' },
  { original: 'красивый', suggestion: 'прекрасный', reason: 'стиль' }
])

test('fast and balanced proofreading make one request with the matching reasoning level', async () => {
  for (const [effort, level] of [
    ['fast', 'low'],
    ['balanced', 'medium']
  ] as const) {
    const p = new ScriptedProvider([() => candidates])
    p.effort = effort
    const edits = await p.checkGrammar('Он сдесь, красивый.')
    assert.equal(edits.length, 2)
    assert.equal(p.calls.length, 1)
    assert.equal(p.calls[0].opts?.reasoning, level)
  }
})

test('thorough proofreading keeps only edits the verifier confirms', async () => {
  const p = new ScriptedProvider([() => candidates, () => '[0]'])
  p.effort = 'thorough'
  const edits = await p.checkGrammar('Он сдесь, красивый.')
  assert.deepEqual(edits.map((e) => e.suggestion), ['здесь'])
  assert.equal(p.calls.length, 2)
  assert.equal(p.calls[0].opts?.reasoning, 'high')
  // The verifier sees the text and the numbered candidates.
  assert.match(p.calls[1].messages[1].content, /Он сдесь/)
  assert.match(p.calls[1].messages[1].content, /"id":1/)
})

test('an unreadable verifier reply keeps every edit; no edits means no verify request', async () => {
  const p = new ScriptedProvider([() => candidates, () => 'I think they are fine'])
  p.effort = 'thorough'
  assert.equal((await p.checkGrammar('Он сдесь, красивый.')).length, 2)
  const q = new ScriptedProvider([() => '[]'])
  q.effort = 'thorough'
  assert.deepEqual(await q.checkGrammar('Всё хорошо.'), [])
  assert.equal(q.calls.length, 1)
})

test('chat-like actions use the chat reasoning level', async () => {
  const p = new ScriptedProvider([() => 'текст'])
  p.effort = 'thorough'
  await p.improveText('текст', 'короче')
  assert.equal(p.calls[0].opts?.reasoning, 'xhigh')
})

test('settings keep the chatgpt-plan kind and the effort; unknown values fall back', () => {
  const ai = normalizeAi({
    activeProfileId: 'b',
    effort: 'thorough',
    profiles: [
      { id: 'a', name: 'A', kind: 'anthropic', baseUrl: '', model: '' },
      { id: 'b', name: 'B', kind: 'chatgpt-plan', baseUrl: '', model: 'm' },
      { id: 'c', name: 'C', kind: 'weird' as never, baseUrl: 'http://x', model: '' }
    ]
  })
  assert.deepEqual(ai.profiles.map((p) => p.kind), ['anthropic', 'chatgpt-plan', 'openai'])
  assert.equal(ai.effort, 'thorough')
  assert.equal(ai.activeProfileId, 'b')
  assert.equal(normalizeAi({ effort: 'max' as never } as never).effort, 'balanced')
  assert.equal(normalizeAi(undefined).effort, 'balanced')
})
