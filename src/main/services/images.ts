/**
 * Pictures inserted into chapters: storing them in the project and serving
 * them to the editor (see @shared/image-types for the layout).
 */

import { protocol } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { IMAGES_DIRNAME } from '@shared/project-types'
import {
  IMAGE_FILE_PATTERN,
  IMAGE_SCHEME,
  IMAGE_SRC_PATTERN,
  MAX_IMAGE_BYTES,
  type ImageMime,
  type SavedImage
} from '@shared/image-types'
import { projectByImageKey } from './allowed-paths'
import { assertThere } from './storage'
import { tMain } from '../i18n'

/** Pixel size from a PNG or JPEG header; null when it is neither. */
export function imageSize(data: Uint8Array): { width: number; height: number; mime: ImageMime } | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  // PNG: signature, then the IHDR chunk with width and height.
  if (
    data.length >= 24 &&
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47 &&
    view.getUint32(12) === 0x49484452
  ) {
    return { width: view.getUint32(16), height: view.getUint32(20), mime: 'image/png' }
  }
  // JPEG: walk the segments up to a start-of-frame marker.
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8) {
    let i = 2
    while (i + 9 < data.length) {
      if (data[i] !== 0xff) {
        i++
        continue
      }
      const marker = data[i + 1]
      if (marker === 0xff) {
        i++
        continue
      }
      // Markers without a length field.
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2
        continue
      }
      const length = view.getUint16(i + 2)
      const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      if (isFrame) {
        return { width: view.getUint16(i + 7), height: view.getUint16(i + 5), mime: 'image/jpeg' }
      }
      i += 2 + length
    }
  }
  return null
}

const imagesDir = (projectPath: string): string => join(projectPath, IMAGES_DIRNAME)

/**
 * Store a picture in the project. The renderer has already converted it to
 * PNG or JPEG; the bytes are checked again here, the name is their hash.
 */
export async function saveImage(projectPath: string, bytes: unknown): Promise<SavedImage> {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new Error(tMain('main.errBadImage'))
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error(tMain('main.errImageTooBig'))
  const size = imageSize(bytes)
  if (!size || size.width < 1 || size.height < 1) throw new Error(tMain('main.errBadImage'))

  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 32)
  const file = `${hash}.${size.mime === 'image/png' ? 'png' : 'jpg'}`
  const dir = imagesDir(projectPath)
  const target = join(dir, file)
  try {
    await fs.access(target)
  } catch {
    // Same atomic pattern as the JSON files: temp file + rename.
    await assertThere(projectPath)
    await fs.mkdir(dir, { recursive: true })
    const tmp = join(dir, `.${file}.${randomUUID()}.tmp`)
    try {
      const handle = await fs.open(tmp, 'w')
      try {
        await handle.writeFile(bytes)
        await handle.sync()
      } finally {
        await handle.close()
      }
      await fs.rename(tmp, target)
    } catch (error) {
      await fs.rm(tmp, { force: true }).catch(() => undefined)
      throw error
    }
  }
  return { src: `${IMAGES_DIRNAME}/${file}`, width: size.width, height: size.height }
}

export interface ImageAsset {
  /** File name inside images/. */
  file: string
  mime: ImageMime
  data: Buffer
  width: number
  height: number
}

/** Read a stored picture for export; null when it is missing or damaged. */
export async function readImage(projectPath: string, src: string): Promise<ImageAsset | null> {
  const m = IMAGE_SRC_PATTERN.exec(src)
  if (!m) return null
  try {
    const data = await fs.readFile(join(imagesDir(projectPath), m[1]))
    const size = imageSize(data)
    if (!size) return null
    return { file: m[1], mime: size.mime, data, width: size.width, height: size.height }
  } catch {
    return null
  }
}

/** Must run before the app is ready. */
export function registerImageScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: IMAGE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }
  ])
}

/** Serve leditor-img://<project key>/<file> from that project's images/. */
export function handleImageProtocol(): void {
  protocol.handle(IMAGE_SCHEME, async (request) => {
    const url = new URL(request.url)
    const root = projectByImageKey(url.hostname)
    const file = decodeURIComponent(url.pathname.replace(/^\//, ''))
    if (!root || !IMAGE_FILE_PATTERN.test(file)) return new Response(null, { status: 404 })
    try {
      const data = await fs.readFile(join(imagesDir(root), file))
      return new Response(data, {
        headers: {
          'content-type': file.endsWith('.png') ? 'image/png' : 'image/jpeg',
          // A file never changes once written (its name is its hash).
          'cache-control': 'max-age=31536000, immutable'
        }
      })
    } catch {
      return new Response(null, { status: 404 })
    }
  })
}
