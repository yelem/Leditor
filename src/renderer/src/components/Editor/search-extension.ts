import { Extension } from '@tiptap/core'
import { type EditorState, Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import { closeHistory } from '@tiptap/pm/history'
import { typeset } from './typography'
import { asWritten, findAll } from '@shared/document-text'

export const searchKey = new PluginKey<SearchState>('book-search')

export interface Match {
  from: number
  to: number
  /** Its start in the text of the document, all text nodes joined. */
  at: number
}

interface SearchState {
  query: string
  caseSensitive: boolean
  wholeWord: boolean
  matches: Match[]
  current: number
  deco: DecorationSet
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    bookSearch: {
      /**
       * Look for the text; the first match from `from` on is the current one.
       * Without `select` the cursor stays where it is.
       */
      setSearch: (query: string, caseSensitive: boolean, wholeWord: boolean, from: number, select: boolean) => ReturnType
      /** From the cursor on, as it may have been put elsewhere since. */
      searchNext: () => ReturnType
      searchPrev: () => ReturnType
      /** Select the match with this index (0-based, clamped). */
      searchGoto: (index: number) => ReturnType
      clearSearch: () => ReturnType
      /** Replace the match one is at and go on to the next; when one is elsewhere, only go to it. */
      replaceCurrent: (replacement: string) => ReturnType
      replaceAll: (replacement: string) => ReturnType
    }
  }
}

const WORD_END = /[\p{L}\p{N}\p{M}_]$/u
const WORD_START = /^[\p{L}\p{N}\p{M}_]/u

/**
 * Find all occurrences of the query in the document's text, each within one
 * paragraph: replaced over its end, two paragraphs would become one. Runs on every
 * edit while a search is active, so it works per text node (one string and
 * two numbers each) rather than per character.
 */
export function computeMatches(doc: PMNode, sought: string, caseSensitive: boolean, wholeWord = false): Match[] {
  if (!sought) return []
  const texts: string[] = []
  const nodePos: number[] = [] // document position of each text node
  const offsets: number[] = [] // its start offset in the joined haystack
  const breaks: number[] = [] // how many ends of a run of text come before it
  let length = 0
  let end = -1
  let broken = 0
  doc.descendants((node, pos) => {
    if (node.isText && typeof node.text === 'string') {
      if (end !== -1 && pos !== end) {
        texts.push('\n')
        length++
        broken++
      }
      end = pos + node.nodeSize
      texts.push(node.text)
      breaks.push(broken)
      nodePos.push(pos)
      offsets.push(length)
      length += node.text.length
    }
  })
  if (texts.length === 0) return []
  const joined = texts.join('')
  const query = asWritten(sought, joined)

  // The text node a haystack offset is in (binary search).
  const nodeAt = (offset: number): number => {
    let lo = 0
    let hi = offsets.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (offsets[mid] <= offset) lo = mid
      else hi = mid - 1
    }
    return lo
  }

  // A sign at the edge of the query has no word to go on.
  const cut = (at: number): boolean =>
    WORD_END.test(joined.slice(Math.max(0, at - 2), at)) && WORD_START.test(joined.slice(at, at + 2))
  const whole = (at: number): boolean => !cut(at) && !cut(at + query.length)

  return findAll(joined, query, caseSensitive, wholeWord ? whole : undefined).map((idx) => {
    const n = nodeAt(idx)
    const from = nodePos[n] + (idx - offsets[n])
    return { from, to: from + query.length, at: idx - breaks[n] }
  })
}

/** What a match is replaced with, its quotes and dashes as in the text around. */
export function typesetAt(tr: Transaction, match: Match, replacement: string): string {
  const start = tr.doc.resolve(match.from).start()
  return typeset(replacement, tr.doc.textBetween(Math.max(start, match.from - 300), match.from, undefined, ' '))
}

function buildDeco(doc: PMNode, matches: Match[], current: number): DecorationSet {
  const decos = matches.map((m, i) =>
    Decoration.inline(m.from, m.to, {
      class: i === current ? 'pm-search pm-search--current' : 'pm-search'
    })
  )
  return DecorationSet.create(doc, decos)
}

export const SearchHighlight = Extension.create({
  name: 'bookSearch',

  addProseMirrorPlugins() {
    return [
      new Plugin<SearchState>({
        key: searchKey,
        state: {
          init() {
            return {
              query: '',
              caseSensitive: false,
              wholeWord: false,
              matches: [],
              current: 0,
              deco: DecorationSet.empty
            }
          },
          apply(tr, value) {
            const meta = tr.getMeta(searchKey) as Partial<SearchState> | undefined
            if (meta) {
              const query = meta.query !== undefined ? meta.query : value.query
              const caseSensitive =
                meta.caseSensitive !== undefined ? meta.caseSensitive : value.caseSensitive
              const wholeWord = meta.wholeWord !== undefined ? meta.wholeWord : value.wholeWord
              const matches = computeMatches(tr.doc, query, caseSensitive, wholeWord)
              let current = meta.current !== undefined ? meta.current : value.current
              if (matches.length === 0) current = 0
              else current = ((current % matches.length) + matches.length) % matches.length
              return { query, caseSensitive, wholeWord, matches, current, deco: buildDeco(tr.doc, matches, current) }
            }
            if (tr.docChanged && value.query) {
              const matches = computeMatches(tr.doc, value.query, value.caseSensitive, value.wholeWord)
              const current = matches.length === 0 ? 0 : Math.min(value.current, matches.length - 1)
              return { ...value, matches, current, deco: buildDeco(tr.doc, matches, current) }
            }
            return value
          }
        },
        props: {
          decorations(state) {
            return searchKey.getState(state)?.deco ?? DecorationSet.empty
          }
        }
      })
    ]
  },

  addCommands() {
    const selectCurrent = (tr: Transaction, st: SearchState): void => {
      const m = st.matches[st.current]
      if (m) tr.setSelection(TextSelection.create(tr.doc, m.from, m.to))
    }

    /** The match that is selected is the current one. */
    const isAt = (state: EditorState, st: SearchState): boolean => {
      const m = st.matches[st.current]
      return m !== undefined && state.selection.from === m.from && state.selection.to === m.to
    }
    const firstFrom = (matches: Match[], pos: number): number =>
      Math.max(0, matches.findIndex((m) => m.from >= pos))
    const goTo = (tr: Transaction, st: SearchState, current: number): void => {
      tr.setMeta(searchKey, { current })
      selectCurrent(tr, { ...st, current })
    }

    return {
      setSearch:
        (query, caseSensitive, wholeWord, from, select) =>
        ({ tr, dispatch, state }) => {
          if (dispatch) {
            const next = computeMatches(state.doc, query, caseSensitive, wholeWord)
            const current = firstFrom(next, from)
            tr.setMeta(searchKey, { query, caseSensitive, wholeWord, current })
            if (select && next.length > 0) {
              tr.setSelection(TextSelection.create(tr.doc, next[current].from, next[current].to))
            }
            dispatch(tr)
          }
          return true
        },
      searchNext:
        () =>
        ({ tr, dispatch, state }) => {
          const st = searchKey.getState(state)
          if (!st || st.matches.length === 0) return false
          if (dispatch) {
            const next = isAt(state, st) ? (st.current + 1) % st.matches.length : firstFrom(st.matches, state.selection.from)
            goTo(tr, st, next)
            dispatch(tr)
          }
          return true
        },
      searchPrev:
        () =>
        ({ tr, dispatch, state }) => {
          const st = searchKey.getState(state)
          if (!st || st.matches.length === 0) return false
          if (dispatch) {
            const n = st.matches.length
            const before = isAt(state, st)
              ? st.current - 1
              : st.matches.filter((m) => m.to <= state.selection.from).length - 1
            goTo(tr, st, (before + n) % n)
            dispatch(tr)
          }
          return true
        },
      searchGoto:
        (index) =>
        ({ tr, dispatch, state }) => {
          const st = searchKey.getState(state)
          if (!st || st.matches.length === 0) return false
          if (dispatch) {
            const current = Math.min(Math.max(0, Math.floor(index)), st.matches.length - 1)
            tr.setMeta(searchKey, { current })
            selectCurrent(tr, { ...st, current })
            dispatch(tr)
          }
          return true
        },
      clearSearch:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            tr.setMeta(searchKey, { query: '', current: 0 })
            dispatch(tr)
          }
          return true
        },
      replaceCurrent:
        (replacement) =>
        ({ tr, dispatch, state }) => {
          const st = searchKey.getState(state)
          const m = st?.matches[st.current]
          if (!st || !m) return false
          if (dispatch) {
            if (!isAt(state, st)) goTo(tr, st, firstFrom(st.matches, state.selection.from))
            else {
              const text = typesetAt(tr, m, replacement)
              closeHistory(tr).insertText(text, m.from, m.to)
              // On past what was put in: it may hold the same word.
              const matches = computeMatches(tr.doc, st.query, st.caseSensitive, st.wholeWord)
              goTo(tr, { ...st, matches }, firstFrom(matches, m.from + text.length))
            }
            dispatch(tr)
          }
          return true
        },
      replaceAll:
        (replacement) =>
        ({ tr, dispatch, state }) => {
          const st = searchKey.getState(state)
          if (!st || st.matches.length === 0) return false
          if (dispatch) {
            closeHistory(tr)
            for (const m of [...st.matches].sort((a, b) => b.from - a.from)) {
              tr.insertText(typesetAt(tr, m, replacement), m.from, m.to)
            }
            tr.setMeta(searchKey, { current: 0 })
            dispatch(tr)
          }
          return true
        }
    }
  }
})
