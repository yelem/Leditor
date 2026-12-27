/**
 * Updates on macOS. The app is not signed with an Apple Developer ID, and the
 * system's updater (Squirrel.Mac) replaces only signed apps. So the app gets
 * the disk image itself, checks it and opens it; the user drags the new
 * version to Applications. With a Developer ID this file can go: electron-
 * updater then does it all, given a `zip` target in electron-builder.yml.
 */

import { app, net, shell } from 'electron'
import { promises as fs } from 'fs'
import { join } from 'path'
import type { UpdateInfo } from 'electron-updater'
import { compareVersions } from '@shared/whats-new'
import { downloadVerified } from './verified-download'

const REPO_URL = 'https://github.com/yelem/leditor'
/** Set at build time to try an update without a release: a folder on a server. */
export const TEST_FEED: string | undefined = import.meta.env.MAIN_VITE_MAC_FEED

export const releasePage = (version: string): string => `${REPO_URL}/releases/tag/v${version}`

const updatesDir = (): string => join(app.getPath('userData'), 'updates')
const imageName = (version: string): string => `Leditor-${version}.dmg`

/** Images of versions already installed are of no more use. */
export async function dropOldImages(): Promise<void> {
  const names = await fs.readdir(updatesDir()).catch(() => [] as string[])
  for (const name of names) {
    const version = /^Leditor-(\d+\.\d+\.\d+)\.dmg$/.exec(name)?.[1]
    if (version && compareVersions(version, app.getVersion()) > 0) continue
    await fs.rm(join(updatesDir(), name), { force: true }).catch(() => undefined)
  }
}

/** Get the disk image of a found update; gives its path. */
export async function downloadImage(info: UpdateInfo, onPercent: (percent: number) => void): Promise<string> {
  if (!/^\d+\.\d+\.\d+$/.test(info.version)) throw new Error(`Unexpected version: ${info.version}`)
  const file = info.files.find((f) => f.url.endsWith('.dmg'))
  if (!file) throw new Error('The release has no .dmg file')
  const base = TEST_FEED ?? `${REPO_URL}/releases/download/v${info.version}/`
  const path = join(updatesDir(), imageName(info.version))
  await downloadVerified(
    { url: new URL(file.url, base).href, sha512: file.sha512, size: file.size },
    path,
    onPercent,
    (url, init) => net.fetch(url, init)
  )
  return path
}

/** Show the image in Finder and quit: a running app cannot be replaced. */
export async function openImageAndQuit(path: string): Promise<void> {
  const error = await shell.openPath(path)
  if (error) throw new Error(error)
  app.quit()
}
