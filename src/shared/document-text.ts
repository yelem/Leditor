import type { DocumentContent, ProseMirrorNode, ProjectStats } from './project-types'

/**
 * Text extraction and word/character counting for a ProseMirror document.
 * Used in main for whole-project stats; usable from the renderer as well.
 */

const BLOCK_TYPES = new Set([
  'paragraph',
  'heading',
  'blockquote',
  'listItem',
  'bulletList',
  'orderedList',
  'codeBlock',
  'horizontalRule'
])

/**
 * Extract flat document text (blocks separated by newlines). `original`: as it
 * is without the suggested edits that wait for the author's decision.
 */
export function documentToText(content: DocumentContent, original = false): string {
  const parts: string[] = []
  const walk = (nodes: ProseMirrorNode[]): void => {
    for (const node of nodes) {
      if (original && node.marks?.some((m) => m.type === 'insertion')) continue
      if (typeof node.text === 'string') parts.push(node.text)
      if (node.content) walk(node.content)
      if (BLOCK_TYPES.has(node.type)) parts.push('\n')
    }
  }
  walk(content.content ?? [])
  return parts.join('').replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * A text as it is searched: without the difference of case (unless asked for)
 * and of straight and curly apostrophes. Always of the same length, so places
 * in it are places in the text.
 */
export function searchable(text: string, caseSensitive: boolean): string {
  let out = text.replace(/[’ʼ]/g, "'")
  if (caseSensitive) return out
  // The Turkish İ becomes two characters in lower case.
  out = out.replace(/İ/g, 'i')
  const lower = out.toLowerCase()
  if (lower.length === out.length) return lower
  return out.replace(/[\s\S]/g, (c) => {
    const l = c.toLowerCase()
    return l.length === 1 ? l : c
  })
}

/**
 * Places of the query in a text, none over another. Unless asked for exactly,
 * "е" also finds "ё", as most texts are typed without it; "ё" finds only itself.
 */
export function findAll(text: string, query: string, exact: boolean, accept?: (at: number) => boolean): number[] {
  const hay = searchable(text, exact)
  const needle = searchable(query, exact)
  if (!needle) return []
  const fold = (s: string): string => (exact ? s : s.replace(/ё/g, 'е'))
  const foldedHay = fold(hay)
  const foldedNeedle = fold(needle)
  const yo = exact ? [] : [...needle.matchAll(/ё/g)].map((m) => m.index)
  const places: number[] = []
  let at = foldedHay.indexOf(foldedNeedle)
  while (at !== -1) {
    const start = at
    const fits = yo.every((i) => hay[start + i] === 'ё') && (!accept || accept(start))
    if (fits) places.push(at)
    at = foldedHay.indexOf(foldedNeedle, at + (fits ? needle.length : 1))
  }
  return places
}

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/gu

/** Words of a text. Chinese and Japanese have no spaces: every character is a word there, as in Word. */
export function countWordsIn(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) return 0
  const signs = trimmed.match(CJK)?.length ?? 0
  if (signs === 0) return trimmed.split(/\s+/).length
  return signs + (trimmed.replace(CJK, ' ').match(/\S*[\p{L}\p{N}]\S*/gu)?.length ?? 0)
}

/** Words and characters of one document (characters exclude block separators). */
export function countDocument(content: DocumentContent): ProjectStats {
  let chars = 0
  const parts: string[] = []

  const walk = (nodes: ProseMirrorNode[]): void => {
    for (const node of nodes) {
      if (typeof node.text === 'string') {
        chars += node.text.length
        parts.push(node.text)
      }
      if (node.content) walk(node.content)
      if (BLOCK_TYPES.has(node.type)) parts.push('\n')
    }
  }
  walk(content.content ?? [])

  return { words: countWordsIn(parts.join('')), chars }
}
