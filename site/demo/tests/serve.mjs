// A plain static server for the built site, under a sub-path as on GitHub Pages.
// `node site/demo/tests/serve.mjs 4180` keeps it running to look at.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import * as path from 'node:path'

const DIST = path.resolve(import.meta.dirname, '../../dist')
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' }

export async function serve(port = 0) {
  const server = createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost')
    const file = path.join(DIST, decodeURIComponent(pathname.replace(/^\/Leditor\//, '/')).replace(/\/$/, '/index.html'))
    try {
      if (!pathname.startsWith('/Leditor/') || !file.startsWith(DIST)) throw new Error('outside')
      const data = await readFile(file)
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(data)
    } catch {
      res.writeHead(404).end()
    }
  })
  await new Promise((done) => server.listen(port, '127.0.0.1', done))
  const home = `http://127.0.0.1:${server.address().port}/Leditor/`
  return { home, url: `${home}demo/`, close: () => server.close() }
}

if (process.argv[1] === import.meta.filename) console.log((await serve(Number(process.argv[2] ?? 4180))).home)
