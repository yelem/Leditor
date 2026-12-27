/** Downloading a file whose size and checksum are known beforehand. */

import { createHash } from 'crypto'
import { createReadStream, promises as fs } from 'fs'
import { dirname } from 'path'

export interface ExpectedFile {
  url: string
  /** Base64, as in the update's description. */
  sha512: string
  /** Bytes; without it there is no progress to tell. */
  size?: number
}

/** No data for this long means the connection is gone. */
const STALL_MS = 60_000

/** True when the file is already there and whole. */
export async function isWhole(path: string, sha512: string): Promise<boolean> {
  const hash = createHash('sha512')
  try {
    for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  } catch {
    return false
  }
  return hash.digest('base64') === sha512
}

/**
 * Get the file to `path`. It takes its name only once the checksum is right:
 * a broken or foreign file never lies there under it.
 */
export async function downloadVerified(
  file: ExpectedFile,
  path: string,
  onPercent: (percent: number) => void,
  fetchFile: (url: string, init: { signal: AbortSignal }) => Promise<Response> = fetch
): Promise<void> {
  if (await isWhole(path, file.sha512)) return
  await fs.mkdir(dirname(path), { recursive: true })
  const part = `${path}.part`
  const stall = new AbortController()
  let timer = setTimeout(() => stall.abort(new Error('The connection was lost')), STALL_MS)
  const out = await fs.open(part, 'w')
  try {
    const res = await fetchFile(file.url, { signal: stall.signal })
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
    const hash = createHash('sha512')
    const reader = res.body.getReader()
    let got = 0
    let told = -1
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      clearTimeout(timer)
      timer = setTimeout(() => stall.abort(new Error('The connection was lost')), STALL_MS)
      hash.update(value)
      await out.writeFile(value)
      got += value.length
      const percent = file.size ? Math.min(100, Math.floor((got / file.size) * 100)) : 0
      if (percent !== told) onPercent((told = percent))
    }
    if (hash.digest('base64') !== file.sha512) throw new Error('The downloaded file is damaged (checksum mismatch)')
    await out.close()
    await fs.rename(part, path)
  } catch (err) {
    await out.close().catch(() => undefined)
    await fs.rm(part, { force: true })
    throw err
  } finally {
    clearTimeout(timer)
  }
}
