import { normalizeChar, normalizeFragment, sameFragment } from './grammar-filter'

/** Stands for a place no edit may touch or cross: a paragraph's end, a pending edit. */
export const NO_EDIT = '\uFFFC'

export interface LocatedEdit {
  /** Indexes into the text, `to` exclusive. */
  from: number
  to: number
  suggestion: string
  reason: string
}

const isWord = (ch: string | undefined): boolean => ch !== undefined && /[\p{L}\p{N}]/u.test(ch)

/** Fragments up to this are shown as the model gave them. */
const WHOLE_CHARS = 40

/**
 * Leave out the words a long fragment and its replacement begin and end with:
 * only what changes is struck through, not the sentence quoted to find it.
 */
export function trimSame(original: string, suggestion: string): { start: number; end: number; suggestion: string } {
  if (original.length <= WHOLE_CHARS) return { start: 0, end: original.length, suggestion }
  const shorter = Math.min(original.length, suggestion.length)
  let start = 0
  while (start < shorter && original[start] === suggestion[start]) start++
  while (start > 0 && !/\s/.test(original[start - 1])) start--
  let tail = 0
  while (tail < shorter - start && original[original.length - 1 - tail] === suggestion[suggestion.length - 1 - tail]) tail++
  while (tail > 0 && !/\s/.test(original[original.length - tail])) tail--
  return { start, end: original.length - tail, suggestion: suggestion.slice(start, suggestion.length - tail) }
}

/**
 * Find the places of a model's edits in the text, tolerating differences in
 * quotes, dashes and spaces. Each edit takes its first occurrence that no other
 * edit has taken, whole words before parts of words.
 */
export function locateEdits(
  text: string,
  edits: Array<{ original: string; suggestion: string; reason: string }>
): { found: LocatedEdit[]; missed: number } {
  // One to one with the text, so the indexes match.
  let hay = ''
  for (let i = 0; i < text.length; i++) hay += normalizeChar(text[i])
  const used: Array<[number, number]> = []
  const found: LocatedEdit[] = []
  let missed = 0

  const search = (needle: string): number => {
    let part = -1
    for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + 1)) {
      const end = at + needle.length
      if (used.some(([s, e]) => at < e && end > s)) continue
      const cut = (isWord(hay[at]) && isWord(hay[at - 1])) || (isWord(hay[end - 1]) && isWord(hay[end]))
      if (!cut) return at
      if (part === -1) part = at
    }
    return part
  }

  for (const edit of edits) {
    const needle = normalizeFragment(edit.original)
    if (!needle.trim()) continue
    let length = needle.length
    let at = search(needle)
    let suggestion = edit.suggestion
    if (at === -1 && needle !== needle.trim()) {
      length = needle.trim().length
      at = search(needle.trim())
      suggestion = suggestion.trim()
    }
    if (at === -1) {
      missed += 1
      continue
    }
    used.push([at, at + length])
    const own = text.slice(at, at + length)
    // Matched loosely, the "fix" can turn out to be the text as it stands.
    if (sameFragment(own, suggestion)) continue
    const cut = trimSame(own, suggestion)
    found.push({ from: at + cut.start, to: at + cut.end, suggestion: cut.suggestion, reason: edit.reason })
  }
  return { found, missed }
}
