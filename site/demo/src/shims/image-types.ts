/**
 * Pictures of the project live in memory, and a browser has no leditor-img:
 * scheme, so they are shown through blob: addresses.
 */
import { IMAGE_SRC_PATTERN, imageUrl as programUrl } from '../../../../src/shared/image-types'
import { readNow } from './fs'

export * from '../../../../src/shared/image-types'

/** A file never changes once written (its name is its hash). */
const urls = new Map<string, string>()

export function imageUrl(projectPath: string, src: string): string | null {
  if (!IMAGE_SRC_PATTERN.test(src)) return null
  const path = `${projectPath}/${src}`
  const known = urls.get(path)
  if (known) return known
  const data = readNow(path)
  if (!data) return null
  const type = src.endsWith('.png') ? 'image/png' : 'image/jpeg'
  const url = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type }))
  urls.set(path, url)
  programUrls.set(url, programUrl(projectPath, src) ?? '')
  return url
}

/** What the program would have called a picture shown at a blob: address. */
const programUrls = new Map<string, string>()

/**
 * Copied text carries the addresses of its pictures, and the editor knows its
 * own only by the program's scheme: the clipboard gets that form.
 */
function translateClipboard(event: ClipboardEvent): void {
  const html = event.clipboardData?.getData('text/html')
  if (!html?.includes('blob:')) return
  event.clipboardData?.setData(
    'text/html',
    html.replace(/blob:[^"'\s<>]+/g, (url) => programUrls.get(url) ?? url)
  )
}
// At the window: after the editor has filled the clipboard.
window.addEventListener('copy', translateClipboard)
window.addEventListener('cut', translateClipboard)
