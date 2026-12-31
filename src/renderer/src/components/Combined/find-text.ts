import type { Node as PMNode } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { type Match, typesetAt } from '../Editor/search-extension'

/** The chapter with these matches replaced; the text keeps its formatting, as when typed over in the editor. */
export function replaceIn(doc: PMNode, matches: Match[], replacement: string): PMNode {
  const tr = EditorState.create({ doc }).tr
  // From the end: the places before stay where they are.
  for (const m of [...matches].sort((a, b) => b.from - a.from)) tr.insertText(typesetAt(tr, m, replacement), m.from, m.to)
  return tr.doc
}

/** Text of a rendered chapter, to turn places in its text into places on the page. */
export interface PageText {
  nodes: Text[]
  /** Where each node starts in the whole text. */
  offsets: number[]
  length: number
}

export function pageText(el: Element): PageText {
  const nodes: Text[] = []
  const offsets: number[] = []
  let length = 0
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    nodes.push(n)
    offsets.push(length)
    length += n.length
  }
  return { nodes, offsets, length }
}

/** The page's range for `size` characters from `at`; null when the page has other text. */
export function pageRange(text: PageText, at: number, size: number): Range | null {
  if (size <= 0 || at + size > text.length) return null
  const locate = (offset: number): number => {
    let lo = 0
    let hi = text.offsets.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (text.offsets[mid] <= offset) lo = mid
      else hi = mid - 1
    }
    return lo
  }
  const a = locate(at)
  const b = locate(at + size - 1)
  const range = document.createRange()
  range.setStart(text.nodes[a], at - text.offsets[a])
  range.setEnd(text.nodes[b], at + size - text.offsets[b])
  return range
}
