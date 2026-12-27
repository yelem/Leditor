import { ImportError } from './model'

/** Parsed XML; null when it is not well-formed. */
export function parseXml(text: string): Document | null {
  const doc = new DOMParser().parseFromString(text.replace(/^[\uFEFF\s]+/, ''), 'text/xml')
  return doc.getElementsByTagName('parsererror').length > 0 ? null : doc
}

export function mustXml(text: string): Document {
  const doc = parseXml(text)
  if (!doc) throw new ImportError('damaged')
  return doc
}

/** Child elements, by local name when given: prefixes and namespace versions differ between programs. */
export function kids(el: Element | null | undefined, name?: string): Element[] {
  if (!el) return []
  const all = Array.from(el.children)
  return name === undefined ? all : all.filter((c) => c.localName === name)
}

export const kid = (el: Element | null | undefined, name: string): Element | null => kids(el, name)[0] ?? null

/** An attribute by local name, whatever its prefix. */
export function attr(el: Element | null | undefined, name: string): string | null {
  if (!el) return null
  for (const a of Array.from(el.attributes)) if (a.localName === name) return a.value
  return null
}

/** All descendants with a local name, in document order. */
export const all = (el: Element | Document, name: string): Element[] =>
  Array.from(el.getElementsByTagNameNS('*', name))

const TYPES: Array<[RegExp, string]> = [
  [/\.png$/i, 'image/png'],
  [/\.jpe?g$/i, 'image/jpeg'],
  [/\.gif$/i, 'image/gif'],
  [/\.webp$/i, 'image/webp'],
  [/\.bmp$/i, 'image/bmp'],
  [/\.svg$/i, 'image/svg+xml']
]

/** A picture's bytes as a Blob; null for formats the browser cannot draw (EMF, TIFF). */
export function pictureBlob(bytes: Uint8Array, name = ''): Blob | null {
  const starts = (...sig: number[]): boolean => sig.every((b, i) => bytes[i] === b)
  const type = starts(0x89, 0x50, 0x4e, 0x47)
    ? 'image/png'
    : starts(0xff, 0xd8)
      ? 'image/jpeg'
      : starts(0x47, 0x49, 0x46)
        ? 'image/gif'
        : starts(0x42, 0x4d)
          ? 'image/bmp'
          : starts(0x52, 0x49, 0x46, 0x46)
            ? 'image/webp'
            : TYPES.find(([re, t]) => re.test(name) && t === 'image/svg+xml')?.[1]
  return type ? new Blob([bytes as BlobPart], { type }) : null
}

export function base64Bytes(text: string): Uint8Array | null {
  try {
    const bin = atob(text.replace(/\s+/g, ''))
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return null
  }
}
