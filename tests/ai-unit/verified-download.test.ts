import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import * as fs from 'node:fs'
import * as http from 'node:http'
import type { AddressInfo } from 'node:net'
import * as os from 'node:os'
import * as path from 'node:path'
import { downloadVerified } from '../../src/main/services/verified-download'

const data = randomBytes(3_000_000)
const sha512 = createHash('sha512').update(data).digest('base64')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leditor-download-'))
let requests = 0
let base = ''
const server = http.createServer((req, res) => {
  requests++
  if (req.url === '/moved') return void res.writeHead(302, { location: '/ok' }).end()
  if (req.url === '/ok') return void res.end(data)
  if (req.url === '/broken') {
    res.writeHead(200, { 'content-length': data.length })
    res.write(data.subarray(0, 1_000_000), () => res.destroy())
    return
  }
  if (req.url === '/foreign') return void res.end(Buffer.alloc(data.length))
  res.writeHead(404).end()
})
before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(() => {
  server.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('a file is downloaded, through a redirect, with its progress', async () => {
  const to = path.join(dir, 'new', 'a.dmg')
  const seen: number[] = []
  await downloadVerified({ url: `${base}/moved`, sha512, size: data.length }, to, (p) => seen.push(p))
  assert.ok(fs.readFileSync(to).equals(data))
  assert.equal(seen.at(-1), 100)
  assert.deepEqual(seen, [...new Set(seen)].sort((a, b) => a - b))
  assert.deepEqual(fs.readdirSync(path.dirname(to)), ['a.dmg'])
})

test('a whole file is not downloaded again', async () => {
  const to = path.join(dir, 'new', 'a.dmg')
  const before = requests
  await downloadVerified({ url: `${base}/ok`, sha512 }, to, () => undefined)
  assert.equal(requests, before)
})

for (const [url, error] of [
  ['/foreign', /checksum/],
  ['/broken', /./],
  ['/none', /HTTP 404/]
] as const) {
  test(`nothing is left of a failed download: ${url}`, async () => {
    const to = path.join(dir, 'failed', 'a.dmg')
    await assert.rejects(downloadVerified({ url: base + url, sha512, size: data.length }, to, () => undefined), error)
    assert.deepEqual(fs.readdirSync(path.dirname(to)), [])
  })
}
