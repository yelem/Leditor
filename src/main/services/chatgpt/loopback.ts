/**
 * The loopback listener that receives the browser's OAuth redirect.
 *
 * Binds to 127.0.0.1 only (never localhost or all interfaces), on the
 * preferred port when free or any free port otherwise — the redirect URI may
 * vary only in its port. Answers just GET {CALLBACK_PATH}; everything else is
 * a 404. Always closed when the attempt ends, whatever the outcome.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { CALLBACK_HOST, CALLBACK_PATH } from './constants'
import { ChatGptAuthError } from './oauth'

export interface CallbackPage {
  status: number
  title: string
  body: string
}

/**
 * Decide what a callback request means. `done` ends the wait with a value or
 * an error; `ignore` answers the browser and keeps listening (a stray or
 * forged request must not end a genuine attempt).
 */
export type CallbackDecision<T> =
  | { kind: 'done'; value: T; page: CallbackPage }
  | { kind: 'fail'; error: Error; page: CallbackPage }
  | { kind: 'ignore'; page: CallbackPage }

export interface Loopback<T> {
  redirectUri: string
  /** Resolves with the decided value; rejects on failure, timeout or cancel. */
  result: Promise<T>
  cancel: () => void
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

function sendPage(res: ServerResponse, page: CallbackPage): void {
  const html =
    `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(page.title)}</title>` +
    '<style>body{font:16px system-ui,sans-serif;margin:15vh auto;max-width:32em;padding:0 1em;color:#222}</style>' +
    `</head><body><h1>${escapeHtml(page.title)}</h1><p>${escapeHtml(page.body)}</p></body></html>`
  res.writeHead(page.status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'"
  })
  res.end(html)
}

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error): void => {
      server.off('listening', onListening)
      reject(err)
    }
    const onListening = (): void => {
      server.off('error', onError)
      resolve((server.address() as AddressInfo).port)
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, CALLBACK_HOST)
  })
}

export async function startLoopback<T>(opts: {
  preferredPort: number
  timeoutMs: number
  decide: (query: URLSearchParams) => CallbackDecision<T>
  notFound: CallbackPage
}): Promise<Loopback<T>> {
  let settle: { resolve: (v: T) => void; reject: (e: Error) => void } | null = null
  const result = new Promise<T>((resolve, reject) => {
    settle = { resolve, reject }
  })
  // The caller may never await a cancelled attempt.
  result.catch(() => undefined)

  let finished = false
  let timer: NodeJS.Timeout | null = null
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', `http://${CALLBACK_HOST}`)
    if (finished || req.method !== 'GET' || url.pathname !== CALLBACK_PATH) {
      sendPage(res, opts.notFound)
      return
    }
    const decision = opts.decide(url.searchParams)
    sendPage(res, decision.page)
    if (decision.kind === 'done') finish(() => settle?.resolve(decision.value))
    else if (decision.kind === 'fail') finish(() => settle?.reject(decision.error))
  })
  // Never let a slow or half-open connection keep the port.
  server.headersTimeout = 10_000
  server.requestTimeout = 10_000

  const finish = (act: () => void): void => {
    if (finished) return
    finished = true
    if (timer) clearTimeout(timer)
    act()
    server.close()
    server.closeAllConnections?.()
  }

  let port: number
  try {
    port = await listen(server, opts.preferredPort)
  } catch {
    try {
      port = await listen(server, 0)
    } catch {
      throw new ChatGptAuthError('port_unavailable')
    }
  }

  timer = setTimeout(() => finish(() => settle?.reject(new ChatGptAuthError('timeout'))), opts.timeoutMs)
  return {
    redirectUri: `http://${CALLBACK_HOST}:${port}${CALLBACK_PATH}`,
    result,
    cancel: () => finish(() => settle?.reject(new ChatGptAuthError('cancelled')))
  }
}
