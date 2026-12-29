import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import { searchable } from '@shared/document-text'

export const searchKey = new PluginKey('book-search')

export interface Match {
  from: number
  to: number
  /** Its start in the text of the document, all text nodes joined. */
  at: number
}

interface SearchState {
  query: string
  caseSensitive: boolean
  matches: Match[]
  current: number
  deco: DecorationSet
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    bookSearch: {
      setSearch: (query: string, caseSensitive: boolean) => ReturnType
      searchNext: () => ReturnType
      searchPrev: () => ReturnType
      /** Select the match with this index (0-based, clamped). */
      searchGoto: (index: number) => ReturnType
      clearSearch: () => ReturnType
      replaceCurrent: (replacement: string) => ReturnType
      replaceAll: (replacement: string) => ReturnType
    }
  }
}

/**
 * Find all occurrences of the query in the document's text, each within one
 * paragraph: replaced over its end, two paragraphs would become one. Runs on every
 * edit while a search is active, so it works per text node (one string and
 * two numbers each) rather than per character.
 */
export function computeMatches(doc: PMNode, query: string, caseSensitive: boolean): Match[] {
  if (!query) return []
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
  const hay = searchable(joined, caseSensitive)
  const needle = searchable(query, caseSensitive)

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

  const matches: Match[] = []
  let idx = hay.indexOf(needle)
  while (idx !== -1) {
    const n = nodeAt(idx)
    const from = nodePos[n] + (idx - offsets[n])
    matches.push({ from, to: from + needle.length, at: idx - breaks[n] })
    idx = hay.indexOf(needle, idx + needle.length)
  }
  return matches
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
              const matches = computeMatches(tr.doc, query, caseSensitive)
              let current = meta.current !== undefined ? meta.current : value.current
              if (matches.length === 0) current = 0
              else current = ((current % matches.length) + matches.length) % matches.length
              return { query, caseSensitive, matches, current, deco: buildDeco(tr.doc, matches, current) }
            }
            if (tr.docChanged && value.query) {
              const matches = computeMatches(tr.doc, value.query, value.caseSensitive)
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
    const selectCurrent = (tr: import('@tiptap/pm/state').Transaction, st: SearchState): void => {
      const m = st.matches[st.current]
      if (m) tr.setSelection(TextSelection.create(tr.doc, m.from, m.to))
    }

    return {
      setSearch:
        (query, caseSensitive) =>
        ({ tr, dispatch, state }) => {
          if (dispatch) {
            tr.setMeta(searchKey, { query, caseSensitive, current: 0 })
            const next = computeMatches(state.doc, query, caseSensitive)
            if (next.length > 0) {
              tr.setSelection(TextSelection.create(tr.doc, next[0].from, next[0].to))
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
            const current = (st.current + 1) % st.matches.length
            tr.setMeta(searchKey, { current })
            selectCurrent(tr, { ...st, current })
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
            const current = (st.current - 1 + st.matches.length) % st.matches.length
            tr.setMeta(searchKey, { current })
            selectCurrent(tr, { ...st, current })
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
            tr.insertText(replacement, m.from, m.to)
            tr.setMeta(searchKey, { query: st.query, caseSensitive: st.caseSensitive, current: st.current })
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
            for (const m of [...st.matches].sort((a, b) => b.from - a.from)) {
              tr.insertText(replacement, m.from, m.to)
            }
            tr.setMeta(searchKey, { query: st.query, caseSensitive: st.caseSensitive, current: 0 })
            dispatch(tr)
          }
          return true
        }
    }
  }
})
