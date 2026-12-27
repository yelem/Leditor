import { ImportError, type ParsedFile } from './model'
import { parseDoc } from './doc'
import { parseDocx } from './docx'
import { decode, detectEncoding } from './encoding'
import { parseEpub } from './epub'
import { parseFb2 } from './fb2'
import { parseHtml } from './html'
import { parseMarkdown } from './markdown'
import { parseOdt } from './odt'
import { parseRtf } from './rtf'
import { parseText } from './text'
import { Archive } from './zip'

export const IMPORT_EXTENSIONS = [
  'docx', 'docm', 'dotx', 'doc', 'odt', 'rtf', 'epub', 'fb2', 'fb2.zip', 'txt', 'text', 'md', 'markdown', 'html', 'htm', 'xhtml'
]
/** For the file picker: a double extension is matched by its last part. */
export const IMPORT_ACCEPT = [...new Set(IMPORT_EXTENSIONS.map((e) => `.${e.split('.').pop()}`)), '.fbz'].join(',')

const MAX_FILE = 300 * 1024 * 1024

export const canImport = (fileName: string): boolean =>
  /\.fbz$/i.test(fileName) || IMPORT_EXTENSIONS.some((e) => fileName.toLowerCase().endsWith(`.${e}`))

/**
 * Read a book file. What it is is decided by its content: a ".doc" is often
 * RTF or a web page, and a book may come zipped.
 */
export async function parseBookFile(fileName: string, bytes: Uint8Array, encoding?: string): Promise<ParsedFile> {
  if (bytes.length === 0) throw new ImportError('empty')
  if (bytes.length > MAX_FILE) throw new ImportError('tooBig')
  const name = fileName.replace(/^.*[\\/]/, '').replace(/(?:\.fb2)?\.(?:zip|fbz)$/i, '').replace(/\.[^.]{1,8}$/, '').trim()
  const parsed = await read(name, fileName.toLowerCase(), bytes, encoding)
  const isText = (b: ParsedFile['blocks'][number]): boolean => b.type === 'image' || !!b.content?.length
  if (!parsed.blocks.some(isText)) throw new ImportError('empty')
  return parsed
}

async function read(name: string, file: string, bytes: Uint8Array, encoding?: string): Promise<ParsedFile> {
  const starts = (...sig: number[]): boolean => sig.every((b, i) => bytes[i] === b)

  if (starts(0x50, 0x4b, 0x03, 0x04)) {
    const zip = await Archive.open(bytes)
    if (zip.has('META-INF/container.xml')) return parseEpub(name, bytes)
    if (zip.has('content.xml')) return parseOdt(name, bytes)
    if (zip.has('[Content_Types].xml')) {
      if (!zip.names.some((n) => /^word\//i.test(n)) && zip.names.some((n) => /^(xl|ppt)\//i.test(n))) {
        throw new ImportError('unsupported')
      }
      return parseDocx(name, bytes)
    }
    const inner = zip.names.find((n) => /\.fb2$/i.test(n))
    const data = inner && (await zip.read(inner))
    if (data) return parseFb2(name, data)
    throw new ImportError('unsupported')
  }
  if (starts(0xd0, 0xcf, 0x11, 0xe0)) return parseDoc(name, bytes)
  if (starts(0x7b, 0x5c, 0x72, 0x74)) return parseRtf(name, bytes)
  // Other files that are not text: pictures, PDF, archives.
  if (starts(0x25, 0x50, 0x44, 0x46) || starts(0x89, 0x50) || starts(0xff, 0xd8, 0xff) || starts(0x52, 0x61, 0x72, 0x21) || starts(0x37, 0x7a)) {
    throw new ImportError('unsupported')
  }

  const head = decode(bytes.subarray(0, 4096), encoding ?? detectEncoding(bytes.subarray(0, 4096)))
  if (/<FictionBook\b/i.test(head) || file.endsWith('.fb2')) return parseFb2(name, bytes)
  if (/\.(x?html?)$/.test(file) || /^\s*(?:<!doctype html|<html\b)/i.test(head)) return parseHtml(name, bytes)
  if (/\.(md|markdown)$/.test(file)) return parseMarkdown(name, bytes)
  if (/\.(docx|docm|dotx|odt|epub|zip|fbz)$/.test(file)) throw new ImportError('damaged')
  // Zero bytes all over a file in no known encoding: it is not text.
  if (!encoding && /\u0000/.test(head)) throw new ImportError('unsupported')
  return parseText(name, bytes, encoding)
}

export { ImportError } from './model'
export type { ParsedFile, Block, ImportErrorCode } from './model'
