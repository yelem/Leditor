import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readSse } from '../../src/main/services/chatgpt/sse'
import { ChatGptPlanProvider, buildResponsesBody } from '../../src/main/services/chatgpt/provider'
import { setChatGptRuntime } from '../../src/main/services/chatgpt/runtime'
import type { ChatGptSessions } from '../../src/main/services/chatgpt/session'
import { ChatGptAuthError } from '../../src/main/services/chatgpt/oauth'
import { EmptyReplyError } from '../../src/main/services/ai-base'

const enc = new TextEncoder()

/** A body that delivers the given byte chunks one by one. */
function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  let i = 0
  return new ReadableStream({
    pull(ctl) {
      if (i < chunks.length) ctl.enqueue(chunks[i++])
      else ctl.close()
    }
  })
}

/** Split bytes into pieces of `size` — cuts through UTF-8 characters too. */
function shred(text: string, size: number): Uint8Array[] {
  const bytes = enc.encode(text)
  const out: Uint8Array[] = []
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.slice(i, i + size))
  return out
}

function sse(events: Array<Record<string, unknown>>): string {
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')
}

async function collect(body: ReadableStream<Uint8Array>): Promise<Array<{ event: string; data: string }>> {
  const out = []
  for await (const ev of readSse(body)) out.push(ev)
  return out
}

test('SSE: events and UTF-8 characters split across network chunks', async () => {
  const text = 'event: a\ndata: {"t":"Привет, мир — ёж 🦔"}\n\nevent: b\r\ndata: x\r\ndata: y\r\n\r\n: keep-alive\n\ndata: last'
  for (const size of [1, 2, 3, 5, 7, 64]) {
    const evs = await collect(streamOf(shred(text, size)))
    assert.deepEqual(evs, [
      { event: 'a', data: '{"t":"Привет, мир — ёж 🦔"}' },
      { event: 'b', data: 'x\ny' },
      { event: 'message', data: 'last' }
    ], `chunk size ${size}`)
  }
})

test('Responses body: only supported fields; system prompts become instructions', () => {
  const body = buildResponsesBody(
    'gpt-x',
    [
      { role: 'system', content: 'Be an editor.' },
      { role: 'user', content: 'Текст' },
      { role: 'assistant', content: 'Ответ' },
      { role: 'user', content: 'Ещё' }
    ],
    'low'
  )
  assert.deepEqual(body, {
    model: 'gpt-x',
    input: [
      { role: 'user', content: 'Текст' },
      { role: 'assistant', content: 'Ответ' },
      { role: 'user', content: 'Ещё' }
    ],
    store: false,
    stream: true,
    instructions: 'Be an editor.',
    reasoning: { effort: 'low' }
  })
  for (const banned of ['max_output_tokens', 'max_tokens', 'max_completion_tokens', 'temperature', 'top_p', 'previous_response_id', 'metadata', 'user']) {
    assert.equal(banned in body, false, banned)
  }
})

// ------------------------------------------------------------ fake runtime --

interface Call {
  url: string
  init: RequestInit
}
let calls: Call[]
let replies: Array<(call: Call) => Response>
let tokens: string[]
let forced: number
let signOut: AbortController
let status = { signedIn: true, planEnabled: true, needsSignIn: false }

function install(): void {
  calls = []
  replies = []
  tokens = ['tok-1', 'tok-2']
  forced = 0
  signOut = new AbortController()
  status = { signedIn: true, planEnabled: true, needsSignIn: false }
  const sessions = {
    accessToken: async (_id: string, force = false) => {
      if (force) forced++
      return force ? tokens[1] : tokens[0]
    },
    signalFor: () => signOut.signal,
    status: async () => ({ storageAvailable: true, registered: true, email: 'a@b', ...status })
  } as unknown as ChatGptSessions
  setChatGptRuntime({
    sessions,
    sleep: async () => undefined,
    fetch: async (url, init) => {
      const call = { url, init: init ?? {} }
      calls.push(call)
      const next = replies.shift()
      if (!next) throw new Error('unexpected request ' + url)
      return next(call)
    }
  })
}

beforeEach(install)

const ok = (events: Array<Record<string, unknown>>, size = 7): Response =>
  new Response(streamOf(shred(sse(events), size)), { status: 200, headers: { 'content-type': 'text/event-stream' } })

const jsonError = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers })

const completed = { type: 'response.completed', response: { status: 'completed', output: [{ content: [{ text: 'Привет, мир' }] }] } }

test('streams text deltas once (no duplicate from response.completed)', async () => {
  replies.push(() =>
    ok([
      { type: 'response.created' },
      { type: 'response.output_item.added', item: { type: 'reasoning' } },
      { type: 'response.reasoning_summary_text.delta', delta: 'secret thoughts' },
      { type: 'response.output_text.delta', delta: 'Привет, ' },
      { type: 'response.output_text.delta', delta: 'мир' },
      { type: 'response.output_text.done', text: 'Привет, мир' },
      completed
    ])
  )
  const deltas: string[] = []
  let thinking = 0
  const p = new ChatGptPlanProvider('p1', 'gpt-x')
  const full = await p.chat([{ role: 'user', content: 'hi' }], {
    onDelta: (d) => deltas.push(d),
    onThinking: () => thinking++,
    maxTokens: 2048,
    reasoning: 'xhigh'
  })
  assert.equal(full, 'Привет, мир')
  assert.deepEqual(deltas, ['Привет, ', 'мир'])
  assert.ok(thinking >= 1)
  // Reasoning text never reaches the caller.
  assert.ok(!deltas.join('').includes('secret'))
  const [call] = calls
  assert.equal(call.url, 'https://api.openai.com/v1/responses')
  assert.equal((call.init.headers as Record<string, string>).Authorization, 'Bearer tok-1')
  assert.equal(call.init.redirect, 'error')
  const body = JSON.parse(String(call.init.body))
  assert.equal('max_output_tokens' in body, false)
  assert.deepEqual(body.reasoning, { effort: 'high' })
})

test('"high" reasoning sends no reasoning field', async () => {
  replies.push(() => ok([{ type: 'response.output_text.delta', delta: 'x' }, completed]))
  await new ChatGptPlanProvider('p1', 'gpt-x').chat([{ role: 'user', content: 'hi' }], { reasoning: 'high' })
  assert.equal('reasoning' in JSON.parse(String(calls[0].init.body)), false)
})

test('a stream that ends without response.completed is an error', async () => {
  replies.push(() => ok([{ type: 'response.output_text.delta', delta: 'Част' }]))
  await assert.rejects(
    new ChatGptPlanProvider('p1', 'gpt-x').chat([{ role: 'user', content: 'hi' }]),
    /connection was lost|оборвалось|обірвалося/i
  )
})

test('response.incomplete is an error; empty + max_output_tokens is EmptyReplyError', async () => {
  replies.push(() =>
    ok([
      { type: 'response.output_text.delta', delta: 'Част' },
      { type: 'response.incomplete', response: { incomplete_details: { reason: 'content_filter' } } }
    ])
  )
  await assert.rejects(new ChatGptPlanProvider('p1', 'gpt-x').chat([{ role: 'user', content: 'hi' }]), /content_filter/)
  replies.push(() => ok([{ type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' } } }]))
  await assert.rejects(new ChatGptPlanProvider('p1', 'gpt-x').chat([{ role: 'user', content: 'hi' }]), EmptyReplyError)
})

test('usage limit after streaming started (response.failed) is reported, not retried', async () => {
  replies.push(() =>
    ok([
      { type: 'response.output_text.delta', delta: 'Нач' },
      { type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'limit' } } }
    ])
  )
  await assert.rejects(new ChatGptPlanProvider('p1', 'gpt-x').chat([{ role: 'user', content: 'hi' }]), /usage limit|chatgpt\.com\/settings\/usage/i)
  assert.equal(calls.length, 1)
})

test('401 renews the token once and retries; a second 401 fails', async () => {
  replies.push(() => jsonError(401, { detail: 'expired' }))
  replies.push((c) => {
    assert.equal((c.init.headers as Record<string, string>).Authorization, 'Bearer tok-2')
    return ok([{ type: 'response.output_text.delta', delta: 'ok' }, completed])
  })
  assert.equal(await new ChatGptPlanProvider('p1', 'gpt-x').chat([{ role: 'user', content: 'hi' }]), 'ok')
  assert.equal(forced, 1)

  replies.push(() => jsonError(401, { detail: 'nope' }))
  replies.push(() => jsonError(401, { detail: 'nope' }))
  await assert.rejects(new ChatGptPlanProvider('p1', 'gpt-x').chat([{ role: 'user', content: 'hi' }]), /401/)
})

test('429 usage limit stops at once; 403 not eligible is explained', async () => {
  replies.push(() => jsonError(429, { error: { code: 'subscription_sharing_usage_limit_exceeded' } }, { 'retry-after': '30' }))
  await assert.rejects(new ChatGptPlanProvider('p1', 'gpt-x').chat([{ role: 'user', content: 'hi' }]), /usage/i)
  assert.equal(calls.length, 1)
  replies.push(() => jsonError(403, { error: { code: 'subscription_sharing_user_not_eligible' } }))
  await assert.rejects(new ChatGptPlanProvider('p1', 'gpt-x').chat([{ role: 'user', content: 'hi' }]), /unavailable for this account|недоступн/i)
})

test('503 is retried a bounded number of times', async () => {
  for (let i = 0; i < 5; i++) replies.push(() => jsonError(503, { detail: 'busy' }))
  await assert.rejects(new ChatGptPlanProvider('p1', 'gpt-x').chat([{ role: 'user', content: 'hi' }]), /temporarily|временно|тимчасово/i)
  assert.equal(calls.length, 3)
})

test('a model that refuses reasoning gets the request again without it', async () => {
  replies.push(() => jsonError(400, { error: { code: 'subscription_sharing_unsupported_capability', param: 'reasoning.effort' } }))
  replies.push((c) => {
    assert.equal('reasoning' in JSON.parse(String(c.init.body)), false)
    return ok([{ type: 'response.output_text.delta', delta: 'ok' }, completed])
  })
  assert.equal(
    await new ChatGptPlanProvider('p1', 'gpt-noreason').chat([{ role: 'user', content: 'hi' }], { reasoning: 'low' }),
    'ok'
  )
})

test('cancel mid-stream rejects with the abort; sign-out aborts too', async () => {
  for (const which of ['caller', 'signout'] as const) {
    install()
    const ctl = new AbortController()
    let push: ((s: string) => void) | null = null
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        push = (s) => c.enqueue(enc.encode(s))
      }
    })
    replies.push(() => new Response(body, { status: 200 }))
    const deltas: string[] = []
    const run = new ChatGptPlanProvider('p1', 'gpt-x').chat([{ role: 'user', content: 'hi' }], {
      signal: ctl.signal,
      onDelta: (d) => deltas.push(d)
    })
    await new Promise((r) => setTimeout(r, 10))
    push!(sse([{ type: 'response.output_text.delta', delta: 'Нач' }]))
    await new Promise((r) => setTimeout(r, 10))
    if (which === 'caller') ctl.abort(new DOMException('stop', 'AbortError'))
    else signOut.abort(new ChatGptAuthError('not_signed_in'))
    if (which === 'caller') await assert.rejects(run, (e: Error) => e.name === 'AbortError')
    else await assert.rejects(run, /not signed in|не подключ|не підключ/i)
    assert.deepEqual(deltas, ['Нач'])
  }
})

test('not signed in / plan not allowed: nothing is sent', async () => {
  status = { signedIn: false, planEnabled: false, needsSignIn: false }
  await assert.rejects(new ChatGptPlanProvider('p1', 'gpt-x').chat([{ role: 'user', content: 'hi' }]), /not signed in|не подключ|не підключ/i)
  status = { signedIn: true, planEnabled: false, needsSignIn: false }
  await assert.rejects(new ChatGptPlanProvider('p1', 'gpt-x').chat([{ role: 'user', content: 'hi' }]), /not allowed|не разреш|не дозвол/i)
  assert.equal(calls.length, 0)
})

test('models: listed in server order, hidden ones dropped, no inference sent', async () => {
  replies.push((c) => {
    assert.equal(c.url, 'https://api.openai.com/v1/models')
    assert.equal(c.init.method, 'GET')
    return new Response(
      JSON.stringify({
        models: [
          { slug: 'b-model', display_name: 'B Model', visibility: 'list' },
          { slug: 'hidden', display_name: 'Hidden', visibility: 'hide' },
          { slug: 'a-model', display_name: 'A Model', visibility: 'list' }
        ]
      }),
      { status: 200 }
    )
  })
  assert.deepEqual(await new ChatGptPlanProvider('p1', '').listModels(), [
    { id: 'b-model', label: 'B Model' },
    { id: 'a-model', label: 'A Model' }
  ])
})

test('grammar on the plan: three chunks share the session, edits merged in order', async () => {
  const p = new ChatGptPlanProvider('p1', 'gpt-x')
  p.effort = 'fast'
  const text = ['Первый абзац сдесь.', 'Второй абзац тоже сдесь.', 'Третий абзац.'].map((s) => s + ' ' + 'слово '.repeat(400)).join('\n')
  for (let i = 0; i < 3; i++) {
    replies.push((c) => {
      const body = JSON.parse(String(c.init.body))
      const userText = body.input[0].content as string
      const edits = userText.includes('сдесь') ? [{ original: 'сдесь', suggestion: 'здесь', reason: 'опечатка' }, { original: 'абзац', suggestion: 'абзац', reason: 'Ошибки нет' }] : []
      return ok([{ type: 'response.output_text.delta', delta: JSON.stringify(edits) }, completed], 13)
    })
  }
  const edits = await p.checkGrammar(text)
  assert.deepEqual(edits.map((e) => e.suggestion), ['здесь', 'здесь'])
  assert.equal(calls.length, 3)
  for (const c of calls) {
    const body = JSON.parse(String(c.init.body))
    assert.equal('max_output_tokens' in body, false)
    assert.deepEqual(body.reasoning, { effort: 'low' })
    assert.match(body.instructions, /proofreader/)
  }
})
