import type { Editor } from '@tiptap/react'
import { NO_EDIT } from '@shared/edit-locate'
import { type SpaceEdit, findSpaces } from '@shared/spaces'

/** One suggested edit (for the review panel). */
export interface SuggestionItem {
  sid: string
  original: string
  suggestion: string
  reason: string
  /** Only spaces change: the words around them, or there would be nothing to see. */
  around?: { before: string; after: string }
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

/** A character of the text and its place in the document. */
export interface MapChar {
  pos: number
  /** NO_EDIT where no edit may be made. */
  ch: string
  /** What is read there: a line break, the text of a pending edit as it was, or nothing. */
  read: string
}

/**
 * Map of document position → character for text nodes in the [from,to] range.
 * Where the text is broken off (a paragraph's end, a picture) and where an edit
 * is pending already there is NO_EDIT: a new one neither crosses nor covers it.
 */
export function buildCharMap(editor: Editor, from: number, to: number): MapChar[] {
  const map: MapChar[] = []
  editor.state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.isText && typeof node.text === 'string') {
      const added = node.marks.some((m) => m.type.name === 'insertion')
      const pending = added || node.marks.some((m) => m.type.name === 'deletion')
      const start = Math.max(pos, from)
      const end = Math.min(pos + node.nodeSize, to)
      const last = map[map.length - 1]
      if (last && last.pos + 1 !== start) map.push({ pos: last.pos + 1, ch: NO_EDIT, read: '\n' })
      for (let p = start; p < end; p++) {
        const ch = node.text[p - pos]
        if (ch !== undefined) map.push({ pos: p, ch: pending ? NO_EDIT : ch, read: added ? '' : ch })
      }
    }
  })
  return map
}

/** The text of the map to be checked, and the index in the map of each of its characters. */
export function readMap(map: MapChar[]): { text: string; index: number[] } {
  let text = ''
  const index: number[] = []
  map.forEach((m, i) => {
    text += m.read
    if (m.read) index.push(i)
  })
  index.push(map.length)
  return { text, index }
}

/** Extra (and missing) spaces; indexes are those of the map. */
export function spacesIn(editor: Editor, map: MapChar[], missing: boolean): SpaceEdit[] {
  if (map.length === 0) return []
  const { doc } = editor.state
  // A picture or a line break inside a paragraph is not its end.
  const isEnd = (pos: number): boolean => {
    const at = doc.resolve(pos)
    return at.parentOffset === at.parent.content.size
  }
  const text = map.map((m) => (m.ch === NO_EDIT && m.read === '\n' && isEnd(m.pos) ? '\n' : m.ch)).join('')
  // A selection may end in the middle of a paragraph.
  return findSpaces(text + (isEnd(map[map.length - 1].pos + 1) ? '\n' : NO_EDIT), missing)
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

/**
 * Accept edits (the new text stays, the old goes) or reject them (the other way
 * round), all as one step of Undo. `sids` null: every edit in the text.
 */
export function decideSuggestions(editor: Editor, accept: boolean, sids: string[] | null): void {
  const stays = accept ? 'insertion' : 'deletion'
  editor
    .chain()
    .command(({ tr, state }) => {
      const gone: Range[] = []
      state.doc.descendants((node, pos) => {
        if (!node.isText) return
        const range = { from: pos, to: pos + node.nodeSize }
        for (const mark of node.marks) {
          const name = mark.type.name
          if (name !== 'insertion' && name !== 'deletion') continue
          if (sids && !sids.includes(mark.attrs.sid as string)) continue
          if (name === stays) tr.removeMark(range.from, range.to, mark)
          else gone.push(range)
        }
      })
      // From the end: the places before stay where they are.
      for (const r of gone.reverse()) tr.delete(r.from, r.to)
      return true
    })
    .run()
}

/** A few words of the paragraph on each side. */
function wordsAround(editor: Editor, { from, to }: Range): { before: string; after: string } {
  const { doc } = editor.state
  const start = doc.resolve(from).start()
  const end = doc.resolve(to).end()
  const before = doc.textBetween(Math.max(start, from - 24), from)
  const after = doc.textBetween(to, Math.min(end, to + 24))
  return {
    before: from - 24 > start ? before.replace(/^\S*\s/, '') : before.trimStart(),
    after: to + 24 < end ? after.replace(/\s\S*$/, '') : after
  }
}

/** Collect the list of suggested edits from the document (by marks). */
export function collectSuggestions(editor: Editor, reasons: Map<string, string>): SuggestionItem[] {
  const del = new Map<string, string>()
  const ins = new Map<string, string>()
  const order: string[] = []
  const seen = new Set<string>()
  const places = new Map<string, Range>()

  editor.state.doc.descendants((node, pos) => {
    if (!node.isText || typeof node.text !== 'string') return
    for (const m of node.marks) {
      const sid = m.attrs.sid as string | null
      if (!sid) continue
      if (!seen.has(sid)) {
        seen.add(sid)
        order.push(sid)
      }
      places.set(sid, { from: places.get(sid)?.from ?? pos, to: pos + node.nodeSize })
      if (m.type.name === 'deletion') del.set(sid, (del.get(sid) ?? '') + node.text)
      if (m.type.name === 'insertion') ins.set(sid, (ins.get(sid) ?? '') + node.text)
    }
  })

  return order.map((sid) => {
    const original = del.get(sid) ?? ''
    const suggestion = ins.get(sid) ?? ''
    const place = places.get(sid)
    const item: SuggestionItem = { sid, original, suggestion, reason: reasons.get(sid) ?? '' }
    return (original + suggestion).trim() || !place ? item : { ...item, around: wordsAround(editor, place) }
  })
}
