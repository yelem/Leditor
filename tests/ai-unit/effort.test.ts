import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createProvider } from '../../src/main/services/ai-provider'

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

interface Seen {
  url: string
  body: Record<string, unknown>
}

function mockFetch(reply: (seen: Seen, n: number) => Response): Seen[] {
  const seen: Seen[] = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const raw = init?.body ?? (input instanceof Request ? await input.text() : '')
    const s = { url, body: JSON.parse(String(raw || '{}')) }
    seen.push(s)
    return reply(s, seen.length)
  }) as typeof fetch
  return seen
}

const compatStream = (text: string): Response =>
  new Response(
    `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`,
    { status: 200, headers: { 'content-type': 'text/event-stream' } }
  )

test('OpenAI-compatible: balanced chat sends no reasoning fields (local models unchanged)', async () => {
  const seen = mockFetch(() => compatStream('ok'))
  const p = createProvider('openai', { apiKey: '', baseUrl: 'http://localhost:1234/v1', model: 'm', effort: 'balanced' })
  assert.equal(await p.chat([{ role: 'user', content: 'hi' }], { reasoning: 'high' }), 'ok')
  assert.equal('reasoning_effort' in seen[0].body, false)
  assert.equal('thinking' in seen[0].body, false)
})

test('OpenAI-compatible: fast/medium/thorough map to reasoning_effort', async () => {
  const seen = mockFetch(() => compatStream('ok'))
  const p = createProvider('openai', { apiKey: 'k', baseUrl: 'https://api.example.com/v1', model: 'm' })
  await p.chat([{ role: 'user', content: 'a' }], { reasoning: 'low' })
  await p.chat([{ role: 'user', content: 'a' }], { reasoning: 'medium' })
  await p.chat([{ role: 'user', content: 'a' }], { reasoning: 'xhigh' })
  assert.deepEqual(seen.map((s) => s.body.reasoning_effort), ['low', 'medium', 'high'])
  assert.deepEqual(seen[0].body.thinking, { type: 'disabled' })
})

test('OpenAI-compatible: a rejected hint is dropped and remembered', async () => {
  const seen = mockFetch((s, n) =>
    n === 1 ? new Response('unknown field reasoning_effort', { status: 400 }) : compatStream('ok')
  )
  const p = createProvider('openai', { apiKey: '', baseUrl: 'http://localhost:9/v1', model: 'mm' })
  assert.equal(await p.chat([{ role: 'user', content: 'a' }], { reasoning: 'medium' }), 'ok')
  assert.equal('reasoning_effort' in seen[1].body, false)
  await p.chat([{ role: 'user', content: 'a' }], { reasoning: 'medium' })
  assert.equal('reasoning_effort' in seen[2].body, false)
})

function claudeStream(text: string): Response {
  const ev = (type: string, data: Record<string, unknown>): string =>
    `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
  const body =
    ev('message_start', {
      message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } }
    }) +
    ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }) +
    ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text } }) +
    ev('content_block_stop', { index: 0 }) +
    ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } }) +
    ev('message_stop', {})
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

test('Claude: balanced chat asks for high effort explicitly; thorough steps down when xhigh is refused', async () => {
  const seen = mockFetch((s, n) => {
    if (n === 2) {
      return new Response(
        JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'output_config.effort: xhigh is not supported' } }),
        { status: 400, headers: { 'content-type': 'application/json' } }
      )
    }
    return claudeStream('ok')
  })
  const p = createProvider('anthropic', { apiKey: 'sk-test', baseUrl: '', model: 'claude-x' })
  assert.equal(await p.chat([{ role: 'user', content: 'hi' }], { reasoning: 'high' }), 'ok')
  assert.equal(await p.chat([{ role: 'user', content: 'hi' }], { reasoning: 'xhigh' }), 'ok')
  assert.deepEqual(
    seen.map((s) => (s.body.output_config as { effort?: string } | undefined)?.effort ?? null),
    ['high', 'xhigh', 'high']
  )
})

test('Claude: the key goes to Anthropic whatever ANTHROPIC_* the system has', async () => {
  const names = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY']
  const before = names.map((n) => process.env[n])
  names.forEach((n, i) => (process.env[n] = i ? 'from-the-system' : 'http://127.0.0.1:9/elsewhere'))
  try {
    let url = ''
    let headers = new Headers()
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      url = String(input instanceof Request ? input.url : input)
      headers = new Headers(init?.headers)
      return Response.json({ data: [], has_more: false, first_id: null, last_id: null })
    }) as typeof fetch
    await createProvider('anthropic', { apiKey: 'mine', baseUrl: '', model: 'm' }).listModels()
    assert.equal(new URL(url).origin, 'https://api.anthropic.com')
    assert.equal(headers.get('x-api-key'), 'mine')
    assert.equal(headers.get('authorization'), null)
  } finally {
    names.forEach((n, i) => {
      if (before[i] === undefined) delete process.env[n]
      else process.env[n] = before[i]
    })
  }
})
