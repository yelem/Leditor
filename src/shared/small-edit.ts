/**
 * Is an edit a correction, or is the text written anew? The assistant helps the
 * author and does not write in their place: only corrections of the chat reach
 * the chapter. The model is told so, and this holds when it does not listen.
 */
import { foldText } from './card-types'

/** A longer passage is judged by its share of new words, up to this many. */
const MOST = 6
/** Longer than any correction needs; also a limit for the table below. */
const MAX_WORDS = 400

/** Words; of a language without spaces, its characters. */
const words = (text: string): string[] =>
  foldText(text).match(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]|[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    row = next
  }
  return row[b.length]
}

/** The same word with a typo mended or in another form. */
const kin = (a: string, b: string): boolean =>
  a === b || (Math.min(a.length, b.length) > 2 && distance(a, b) <= Math.max(a.length, b.length) * 0.4)

/** How many words were put in, taken out or replaced by others. */
export function changedWords(original: string, suggestion: string): number {
  const a = words(original)
  const b = words(suggestion)
  if (Math.max(a.length, b.length) > MAX_WORDS) return a.join(' ') === b.join(' ') ? 0 : Infinity
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (kin(a[i - 1], b[j - 1]) ? 0 : 1))
    }
    row = next
  }
  return row[b.length]
}

export function isSmallEdit(edit: { original: string; suggestion: string }): boolean {
  const limit = Math.min(MOST, 2 + Math.floor(words(edit.original).length / 10))
  return changedWords(edit.original, edit.suggestion) <= limit
}
