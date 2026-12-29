// The browser demo: the program's own interface and the program's own handlers
// of the main process, with Electron and Node replaced by the small stand-ins
// in src/shims. Everything lives in the page's memory; nothing is sent.
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const REPO = resolve(import.meta.dirname, '../..')
const shim = (name: string): string => resolve(import.meta.dirname, 'src/shims', name)
const { version } = JSON.parse(readFileSync(resolve(REPO, 'package.json'), 'utf8')) as { version: string }

// As in the program (electron.vite.config.ts); pictures are blob: here.
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self' blob:",
  "base-uri 'none'",
  "form-action 'none'"
].join('; ')

const csp: Plugin = {
  name: 'leditor-demo-csp',
  apply: 'build',
  transformIndexHtml: (html) =>
    html.replace(
      '<meta charset="UTF-8" />',
      `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`
    )
}

export default defineConfig({
  root: import.meta.dirname,
  // Works at any address: /demo/ of the site as well as a local folder.
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(version),
    // Read by main code only to tell how paths are compared.
    'process.platform': JSON.stringify('linux')
  },
  resolve: {
    alias: [
      { find: /^electron$/, replacement: shim('electron.ts') },
      { find: /^node:fs$/, replacement: shim('fs.ts') },
      { find: /^node:crypto$/, replacement: shim('crypto.ts') },
      { find: /^node:path$/, replacement: 'path-browserify' },
      { find: /^@shared\/image-types$/, replacement: shim('image-types.ts') },
      { find: '@renderer', replacement: resolve(REPO, 'src/renderer/src') },
      { find: '@shared', replacement: resolve(REPO, 'src/shared') }
    ]
  },
  build: { outDir: '../dist/demo', emptyOutDir: true, assetsInlineLimit: 0 },
  plugins: [react(), csp]
})
