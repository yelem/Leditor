import JSZip from 'jszip'
import { ImportError } from './model'

/** More than any book needs; stops an archive that unpacks to gigabytes. */
const MAX_ENTRY = 150 * 1024 * 1024
const MAX_TOTAL = 600 * 1024 * 1024
const MAX_ENTRIES = 20_000

/** An archive read with limits on what it may unpack to. */
export class Archive {
  private total = 0
  private byLower = new Map<string, string>()

  private constructor(private zip: JSZip) {
    for (const name of Object.keys(zip.files)) this.byLower.set(name.toLowerCase(), name)
  }

  static async open(bytes: Uint8Array): Promise<Archive> {
    let zip: JSZip
    try {
      zip = await JSZip.loadAsync(bytes)
    } catch (err) {
      throw new ImportError(/encrypt/i.test(String(err)) ? 'protected' : 'damaged')
    }
    if (Object.keys(zip.files).length > MAX_ENTRIES) throw new ImportError('tooBig')
    return new Archive(zip)
  }

  get names(): string[] {
    return Object.values(this.zip.files)
      .filter((f) => !f.dir)
      .map((f) => f.name)
  }

  has(path: string): boolean {
    return this.byLower.has(path.toLowerCase())
  }

  /** A file's bytes; null when it is not there. Names are matched in any case. */
  read(path: string): Promise<Uint8Array | null> {
    const name = this.byLower.get(path.toLowerCase())
    const file = name === undefined ? null : this.zip.file(name)
    if (!file) return Promise.resolve(null)
    return new Promise((resolve, reject) => {
      const parts: Uint8Array[] = []
      let size = 0
      // Counted while unpacking: the size an archive declares may be a lie.
      const stream = (
        file as unknown as {
          internalStream: (type: 'uint8array') => {
            on: (event: string, cb: (arg: never) => void) => unknown
            resume: () => void
            pause: () => void
          }
        }
      ).internalStream('uint8array')
      stream.on('data', ((chunk: Uint8Array) => {
        size += chunk.length
        this.total += chunk.length
        if (size > MAX_ENTRY || this.total > MAX_TOTAL) {
          stream.pause()
          reject(new ImportError('tooBig'))
          return
        }
        parts.push(chunk)
      }) as never)
      stream.on('error', (() => reject(new ImportError('damaged'))) as never)
      stream.on('end', (() => {
        const out = new Uint8Array(size)
        let at = 0
        for (const p of parts) {
          out.set(p, at)
          at += p.length
        }
        resolve(out)
      }) as never)
      stream.resume()
    })
  }
}

/** `path` from inside the folder of `base`, as archives name their files. */
export function resolvePath(base: string, path: string): string {
  let clean = path.split('#')[0].split('?')[0]
  try {
    clean = decodeURIComponent(clean)
  } catch {
    // Not percent-encoded after all.
  }
  if (clean.startsWith('/')) return clean.slice(1)
  const parts = base.split('/').slice(0, -1)
  for (const part of clean.split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/')
}
