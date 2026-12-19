# AI layer unit tests

`npm run test:ai` checks the AI layer against fakes — no network, no real
accounts, no secrets. Each `*.test.ts` is bundled with esbuild (the `@shared`
alias resolved, `electron` replaced by `electron-stub.ts`) and run with
`node:test`.

| File | Checks |
|---|---|
| `grammar.test.ts` | Proofreading edits that change nothing ("no error here") are dropped; dash/quote fixes are kept; effort levels pick the reasoning depth; *Thorough* keeps only edits a second request confirms; settings keep the `chatgpt-plan` kind and the effort. |
| `effort.test.ts` | Claude and OpenAI-compatible requests carry the right effort fields; local models get nothing new at *Balanced*; refused fields are dropped. |
| `chatgpt-provider.test.ts` | ChatGPT plan requests: SSE split inside UTF-8 characters, no duplicated text, only supported Responses fields, `store: false`, incomplete / failed / broken streams, 401 renewal, 403 / 429 / 503 handling, cancel and sign-out mid-stream, model list, proofreading in parallel chunks. |
| `stats.test.ts` | Not AI, but pure logic that fits here: week and month summaries, the year heat map (53 weeks, quartile levels), the chapter list orders, the per-chapter writing log (old logs, pruning, damaged entries). |
| `chatgpt-session.test.ts` | Sign in with ChatGPT against a fake OpenAI (real loopback listener, signed ID tokens): registration and reuse of the issued client id and host id, PKCE, state / nonce / audience / expiry checks, declined plan scope, account mismatch, cancel, busy port, one shared refresh with rotation, sign-out during a refresh, unusable refresh token, revocation, no plain-text storage. |

Usage: `node tests/ai-unit/run.mjs [file-regex]`, e.g. `node tests/ai-unit/run.mjs session`.

A real sign-in with a ChatGPT account is not covered here and has to be
checked by hand (see the release notes of the version that added it).
