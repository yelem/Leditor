import type { Editor } from '@tiptap/react'
import { NO_EDIT } from '@shared/edit-locate'

/** One suggested edit (for the review panel). */
export interface SuggestionItem {
  sid: string
  original: string
  suggestion: string
  reason: string
}

let counter = 0
export function newSid(): string {
  counter += 1
  return `sg-${Date.now()}-${counter}`
}

interface Range {
  from: number
  to: number
}

/**
 * Map of document position → character for text nodes in the [from,to] range.
 * Where the text is broken off (a paragraph's end, a picture) and where an edit
 * is pending already there is NO_EDIT: a new one neither crosses nor covers it.
 */
export function buildCharMap(editor: Editor, from: number, to: number): Array<{ pos: number; ch: string }> {
  const map: Array<{ pos: number; ch: string }> = []
  editor.state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.isText && typeof node.text === 'string') {
      const pending = node.marks.some((m) => m.type.name === 'deletion' || m.type.name === 'insertion')
      const start = Math.max(pos, from)
      const end = Math.min(pos + node.nodeSize, to)
      const last = map[map.length - 1]
      if (last && last.pos + 1 !== start) map.push({ pos: last.pos + 1, ch: NO_EDIT })
      for (let p = start; p < end; p++) {
        const ch = node.text[p - pos]
        if (ch !== undefined) map.push({ pos: p, ch: pending ? NO_EDIT : ch })
      }
    }
  })
  return map
}

/**
 * Suggest an edit of the [from,to] range: the text there stays as it is, with
 * its formatting, marked as a deletion, and the new text comes after it marked
 * as an insertion. Both carry the sid.
 */
export function applyReplaceSuggestion(
  editor: Editor,
  from: number,
  to: number,
  suggestion: string,
  sid: string
): void {
  editor
    .chain()
    .command(({ tr, state }) => {
      const del = state.schema.marks.deletion.create({ sid })
      const ins = state.schema.marks.insertion.create({ sid })
      if (suggestion.length > 0) {
        tr.insertText(suggestion, to)
        tr.addMark(to, to + suggestion.length, ins)
      }
      if (to > from) tr.addMark(from, to, del)
      return true
    })
    .run()
}

function findMarkRanges(editor: Editor, markName: string, sid: string): Range[] {
  const ranges: Range[] = []
  editor.state.doc.descendants((node, pos) => {
    if (!node.isText) return
    const has = node.marks.some((m) => m.type.name === markName && m.attrs.sid === sid)
    if (has) ranges.push({ from: pos, to: pos + node.nodeSize })
  })
  return ranges
}

/** Scroll the editor to the edit and select it. */
export function scrollToSuggestion(editor: Editor, sid: string): void {
  const ranges = [...findMarkRanges(editor, 'deletion', sid), ...findMarkRanges(editor, 'insertion', sid)]
  if (ranges.length === 0) return
  const from = Math.min(...ranges.map((r) => r.from))
  const to = Math.max(...ranges.map((r) => r.to))
  editor.chain().setTextSelection({ from, to }).run()
}

/** Accept an edit: remove deletions, unmark insertions (keep the text). */
export function acceptSuggestion(editor: Editor, sid: string): void {
  editor
    .chain()
    .command(({ tr, state }) => {
      for (const r of findMarkRanges(editor, 'insertion', sid)) {
        tr.removeMark(r.from, r.to, state.schema.marks.insertion)
      }
      const dels = findMarkRanges(editor, 'deletion', sid).sort((a, b) => b.from - a.from)
      for (const r of dels) tr.delete(r.from, r.to)
      return true
    })
    .run()
}

/** Collect the list of suggested edits from the document (by marks). */
export function collectSuggestions(editor: Editor, reasons: Map<string, string>): SuggestionItem[] {
  const del = new Map<string, string>()
  const ins = new Map<string, string>()
  const order: string[] = []
  const seen = new Set<string>()

  editor.state.doc.descendants((node) => {
    if (!node.isText || typeof node.text !== 'string') return
    for (const m of node.marks) {
      const sid = m.attrs.sid as string | null
      if (!sid) continue
      if (!seen.has(sid)) {
        seen.add(sid)
        order.push(sid)
      }
      if (m.type.name === 'deletion') del.set(sid, (del.get(sid) ?? '') + node.text)
      if (m.type.name === 'insertion') ins.set(sid, (ins.get(sid) ?? '') + node.text)
    }
  })

  return order.map((sid) => ({
    sid,
    original: del.get(sid) ?? '',
    suggestion: ins.get(sid) ?? '',
    reason: reasons.get(sid) ?? ''
  }))
}

/** Reject an edit: remove insertions, unmark deletions (restore the text). */
export function rejectSuggestion(editor: Editor, sid: string): void {
  editor
    .chain()
    .command(({ tr, state }) => {
      for (const r of findMarkRanges(editor, 'deletion', sid)) {
        tr.removeMark(r.from, r.to, state.schema.marks.deletion)
      }
      const ins = findMarkRanges(editor, 'insertion', sid).sort((a, b) => b.from - a.from)
      for (const r of ins) tr.delete(r.from, r.to)
      return true
    })
    .run()
}
