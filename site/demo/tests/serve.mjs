// A plain static server for the built demo, under a sub-path as on the site.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import * as path from 'node:path'

const DIST = path.resolve(import.meta.dirname, '../dist')
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }

export async function serve(port = 0) {
  const server = createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost')
    const file = path.join(DIST, decodeURIComponent(pathname.replace(/^\/demo\//, '/')).replace(/\/$/, '/index.html'))
    try {
      if (!pathname.startsWith('/demo/') || !file.startsWith(DIST)) throw new Error('outside')
      const data = await readFile(file)
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(data)
    } catch {
      res.writeHead(404).end()
    }
  })
  await new Promise((done) => server.listen(port, '127.0.0.1', done))
  return { url: `http://127.0.0.1:${server.address().port}/demo/`, close: () => server.close() }
}
