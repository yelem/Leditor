// Shared by the test suites: how the built app is started with a profile of
// its own, and its words in any interface language.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { build } from 'esbuild'

const REPO = path.resolve(import.meta.dirname, '..')

/**
 * Write a launcher that keeps the app's data in `userData`, and its settings:
 * by default a user past the questions of the first start.
 */
export function writeLauncher(file, userData, { app = REPO, settings = { welcomed: true } } = {}) {
  if (settings) {
    fs.mkdirSync(userData, { recursive: true })
    fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify(settings))
  }
  fs.writeFileSync(
    file,
    `const { app } = require('electron'); app.setPath('userData', ${JSON.stringify(userData)}); require(${JSON.stringify(path.join(app, 'out/main/index.js'))});\n`
  )
  return file
}

/** The app's dictionaries (src/shared/i18n). */
export async function loadI18n() {
  const out = await build({
    entryPoints: [path.join(REPO, 'src/shared/i18n/index.ts')],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    alias: { '@shared': path.join(REPO, 'src/shared') }
  })
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].contents).toString('base64')}`)
}
