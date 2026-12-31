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
 * quotes, dashes and spaces. Each edit takes an occurrence that no other edit
 * has taken: whole words before parts of words, then one in the part of the
 * text it was found in, then one after the edit before it, then the first.
 */
export function locateEdits(
  text: string,
  edits: Array<{ original: string; suggestion: string; reason: string; within?: [number, number] }>
): { found: LocatedEdit[]; missed: number } {
  // One to one with the text, so the indexes match.
  let hay = ''
  for (let i = 0; i < text.length; i++) hay += normalizeChar(text[i])
  const used: Array<[number, number]> = []
  const found: LocatedEdit[] = []
  let missed = 0
  /** Where the last edit of the same part ended: a model goes through it in order. */
  let last: { part: number; end: number } | null = null

  // The text with every run of spaces as one: a model quotes it like that.
  let tight = ''
  const tightAt: number[] = []
  for (let i = 0; i < hay.length; i++) {
    if (hay[i] === ' ' && hay[i - 1] === ' ') continue
    tight += hay[i]
    tightAt.push(i)
  }
  tightAt.push(hay.length)

  const search = (needle: string, within?: [number, number], loose = false, only = false): [number, number] | null => {
    const where = loose ? tight : hay
    let best: [number, number] | null = null
    let bestScore = -1
    for (let i = where.indexOf(needle); i !== -1; i = where.indexOf(needle, i + 1)) {
      const at = loose ? tightAt[i] : i
      const end = loose ? tightAt[i + needle.length - 1] + 1 : i + needle.length
      if (used.some(([s, e]) => at < e && end > s)) continue
      const cut = (isWord(hay[at]) && isWord(hay[at - 1])) || (isWord(hay[end - 1]) && isWord(hay[end]))
      const here = !within || (at >= within[0] && end <= within[1])
      if (only && (cut || !here)) continue
      const next = !within || last?.part !== within[0] || at >= last.end
      const score = (cut ? 0 : 4) + (here ? 2 : 0) + (next ? 1 : 0)
      if (score > bestScore) {
        best = [at, end]
        bestScore = score
      }
      if (score === 7) break
    }
    return best
  }

  for (const edit of edits) {
    const needle = normalizeFragment(edit.original)
    if (!needle.trim()) continue
    // Everything inside its own part first: the same words may stand elsewhere too.
    const bare = needle.trim().replace(/ +/g, ' ')
    let suggestion = edit.suggestion
    let place = search(needle, edit.within, false, Boolean(edit.within))
    if (!place && edit.within) {
      place = search(bare, edit.within, true, true)
      if (place) suggestion = suggestion.trim()
    }
    place ??= search(needle, edit.within)
    if (!place && needle !== needle.trim()) {
      place = search(needle.trim(), edit.within)
      suggestion = suggestion.trim()
    }
    if (!place) {
      place = search(bare, edit.within, true)
      suggestion = suggestion.trim()
    }
    if (!place) {
      missed += 1
      continue
    }
    used.push(place)
    const [at, end] = place
    if (edit.within) last = { part: edit.within[0], end }
    const own = text.slice(at, end)
    // Matched loosely, the "fix" can turn out to be the text as it stands.
    if (sameFragment(own, suggestion)) continue
    const cut = trimSame(own, suggestion)
    found.push({ from: at + cut.start, to: at + cut.end, suggestion: cut.suggestion, reason: edit.reason })
  }
  return { found, missed }
}
