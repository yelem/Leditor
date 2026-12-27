import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'

/**
 * Page view: the chapter is shown as separate sheets of A4 proportions, like
 * Word's print layout. A view-only feature — the document is not touched.
 *
 * How it works. The text is laid out as one long sheet; the plugin measures
 * where each page would end and puts a spacer at that point, as tall as the
 * rest of the page plus the bottom margin, the gap between sheets and the next
 * top margin. The spacer paints the gap (desk colour) across the sheet, so
 * the one long sheet looks like a stack of pages.
 *
 * Where a page ends inside a paragraph, the spacer is an inline block at the
 * start of the first line that does not fit: the line before it keeps its
 * natural wrap (and its justification), the line after it starts the new
 * page. A page that ends between blocks, or before a block's first line, gets
 * a block-level spacer inside that block, so the block's own top margin stays
 * on the previous page and the shift is exactly the spacer's height.
 *
 * Measuring needs the natural layout, so a recount removes the spacers,
 * measures and puts the new ones back within one task — nothing is painted in
 * between. It runs after typing pauses, on width changes and on demand.
 */

/** Height of a page relative to its width (A4). */
const PAGE_RATIO = 297 / 210
/** Desk gap between two sheets, px. */
const PAGE_GAP = 24
/** How far the gap band reaches past the sheet's sides, px. */
const GAP_BLEED = 32
/** Typing pause before the pages are recounted, ms. */
const RECOUNT_DELAY = 250

interface PageBreak {
  /** Document position of the spacer. */
  pos: number
  /** Inline (mid-paragraph) or block (before a block's first line). */
  inline: boolean
  /** Spacer height, px. */
  height: number
  /** Height of the part that fills the rest of the page, px. */
  fill: number
  /** Distance from the spacer's left edge to the sheet's outer left edge, px. */
  offsetX: number
  /** The sheet it was measured on: several chapters can be on screen. */
  sheet: Geometry
}

interface PaginationState {
  enabled: boolean
  breaks: PageBreak[]
  decorations: DecorationSet
}

type Meta = { enabled?: boolean; breaks?: PageBreak[] }

export const paginationKey = new PluginKey<PaginationState>('pagination')

/** Sheet geometry shared with the spacers (paddings come from CSS). */
interface Geometry {
  sheetWidth: number
  padTop: number
  padBottom: number
}

function spacerDom(b: PageBreak): HTMLElement {
  const el = document.createElement(b.inline ? 'span' : 'div')
  el.className = `pb-spacer${b.inline ? ' pb-spacer--inline' : ''}`
  el.contentEditable = 'false'
  el.setAttribute('aria-hidden', 'true')
  el.style.height = `${b.height}px`
  const gap = document.createElement('span')
  gap.className = 'pb-gap'
  gap.style.top = `${b.fill + b.sheet.padBottom}px`
  // The band runs past the sheet's edges to cover its shadow there.
  gap.style.left = `${-b.offsetX - GAP_BLEED}px`
  gap.style.width = `${b.sheet.sheetWidth + 2 * GAP_BLEED}px`
  gap.style.setProperty('--pb-bleed', `${GAP_BLEED}px`)
  el.appendChild(gap)
  return el
}

function buildDecorations(state: EditorState, breaks: PageBreak[]): DecorationSet {
  return DecorationSet.create(
    state.doc,
    breaks.map((b) =>
      Decoration.widget(b.pos, () => spacerDom(b), {
        side: -1,
        ignoreSelection: true,
        key: `pb-${b.pos}-${b.inline ? 'i' : 'b'}-${Math.round(b.height)}-${Math.round(b.offsetX)}`
      })
    )
  )
}

/**
 * Measure the natural layout and find the page ends. Called with no spacers
 * in the document.
 */
function measure(view: EditorView): { breaks: PageBreak[]; pages: number; geometry: Geometry } | null {
  const sheet = view.dom.closest<HTMLElement>('.editor__page')
  if (!sheet) return null
  const cs = getComputedStyle(sheet)
  const padTop = parseFloat(cs.paddingTop) || 0
  const padBottom = parseFloat(cs.paddingBottom) || 0
  const borderTop = parseFloat(cs.borderTopWidth) || 0
  const sheetRect = sheet.getBoundingClientRect()
  if (sheetRect.width < 50) return null
  const sheetWidth = sheetRect.width
  const pageHeight = Math.round(sheetWidth * PAGE_RATIO)
  const body = pageHeight - padTop - padBottom
  if (body < 100) return null
  const geometry = { sheetWidth, padTop, padBottom }
  // Natural y is measured from the top of the first page's content area.
  const origin = sheetRect.top + borderTop + padTop
  const sheetLeft = sheetRect.left

  const breaks: PageBreak[] = []
  let pageStart = 0
  let pageEnd = body
  const gapTotal = padBottom + PAGE_GAP + padTop

  const addBreak = (pos: number, inline: boolean, y: number, left: number): void => {
    const fill = Math.max(0, pageEnd - y)
    breaks.push({ pos, inline, height: fill + gapTotal, fill, offsetX: left - sheetLeft, sheet: geometry })
    pageStart = y
    pageEnd = y + body
  }

  const coordsTop = (pos: number): { top: number; bottom: number; left: number } | null => {
    try {
      return view.coordsAtPos(pos, 1)
    } catch {
      return null
    }
  }

  view.state.doc.descendants((node, pos) => {
    if (!node.isTextblock && !node.isAtom) return true
    const dom = view.nodeDOM(pos)
    if (!(dom instanceof HTMLElement)) return false
    const rect = dom.getBoundingClientRect()
    let top = rect.top - origin
    const bottom = rect.bottom - origin
    const contentLeft = rect.left + (parseFloat(getComputedStyle(dom).paddingLeft) || 0)

    if (!node.isTextblock || node.content.size === 0) {
      // An atom (a rule) or an empty line moves whole.
      if (bottom > pageEnd + 0.5 && top > pageStart + 0.5) {
        addBreak(node.isTextblock ? pos + 1 : pos, false, top, node.isTextblock ? contentLeft : rect.left)
      }
      return false
    }

    const start = pos + 1
    const end = pos + node.nodeSize - 1
    let from = start
    // A block can span several pages: keep cutting while it runs over.
    for (let guard = 0; bottom > pageEnd + 0.5 && guard < 200; guard++) {
      // The first position whose line does not fit on the page.
      const limit = origin + pageEnd + 0.5
      let lo = from
      let hi = end
      let found = -1
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        const c = coordsTop(mid)
        if (!c) break
        if (c.bottom > limit) {
          found = mid
          hi = mid - 1
        } else {
          lo = mid + 1
        }
      }
      if (found < 0) break
      const line = coordsTop(found)
      if (!line) break
      const lineTop = line.top - origin
      // A single line taller than a page: nothing sensible to do.
      if (lineTop <= pageStart + 0.5) break
      top = lineTop
      addBreak(found, found !== start, top, contentLeft)
      from = found + 1
    }
    return false
  })

  return { breaks, pages: breaks.length + 1, geometry }
}

/** Remove the spacers, measure, put the new ones back; size the last sheet. */
export function recountPages(view: EditorView): void {
  const st = paginationKey.getState(view.state)
  if (!st) return
  const sheet = view.dom.closest<HTMLElement>('.editor__page')
  if (!st.enabled) {
    if (sheet) {
      sheet.style.minHeight = ''
      sheet.classList.remove('is-paged')
    }
    if (st.breaks.length) view.dispatch(view.state.tr.setMeta(paginationKey, { breaks: [] }))
    return
  }
  if (!sheet || !sheet.isConnected) return
  const scroller = sheet.closest<HTMLElement>('.editor__scroll')
  const scrollTop = scroller?.scrollTop ?? 0
  sheet.style.minHeight = ''
  if (st.breaks.length) view.dispatch(view.state.tr.setMeta(paginationKey, { breaks: [] }))
  const result = measure(view)
  if (!result) return
  view.dispatch(view.state.tr.setMeta(paginationKey, { breaks: result.breaks }))
  // The last sheet is a full page too: the content box grows to its end.
  const cs = getComputedStyle(sheet)
  const padTop = parseFloat(cs.paddingTop) || 0
  const padBottom = parseFloat(cs.paddingBottom) || 0
  const body = Math.round(result.geometry.sheetWidth * PAGE_RATIO) - padTop - padBottom
  const gapTotal = padBottom + PAGE_GAP + padTop
  sheet.style.minHeight = `${result.pages * body + (result.pages - 1) * gapTotal}px`
  sheet.classList.add('is-paged')
  if (scroller) scroller.scrollTop = scrollTop
}

function sameBreaks(a: PageBreak[], b: PageBreak[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (x, i) =>
        x.pos === b[i].pos &&
        x.inline === b[i].inline &&
        Math.abs(x.height - b[i].height) < 0.5 &&
        Math.abs(x.offsetX - b[i].offsetX) < 0.5
    )
  )
}

/** Column the caret keeps through a run of Up/Down presses across pages. */
let goal: { view: EditorView; head: number; x: number } | null = null

/**
 * Up/Down onto a page gap. The browser moves the caret by lines itself, but
 * the next "line" is then the spacer — an uneditable block most of a page
 * tall — and Chromium found no place for the caret there and sent it to the
 * end (or start) of the chapter. When the line beyond the caret is a spacer,
 * step over it to the first (last) line of the next (previous) page, in the
 * same column. Elsewhere the browser's own movement is kept.
 */
function crossPageGap(view: EditorView, dir: 1 | -1, extend: boolean): boolean {
  const { selection } = view.state
  const head = selection.head
  let caret: { left: number; top: number; bottom: number }
  try {
    // A position where a line wraps belongs to both lines: take the one the
    // caret is drawn on for this direction's neighbour test.
    caret = view.coordsAtPos(head, dir === 1 ? -1 : 1)
  } catch {
    return false
  }
  const lineHeight = Math.max(8, caret.bottom - caret.top)
  const spacers = view.dom.querySelectorAll<HTMLElement>('.pb-spacer')
  let target: number | null = null
  for (const el of spacers) {
    const r = el.getBoundingClientRect()
    const next =
      dir === 1
        ? r.top >= caret.bottom - 2 && r.top <= caret.bottom + lineHeight * 0.75
        : r.bottom <= caret.top + 2 && r.bottom >= caret.top - lineHeight * 0.75
    if (!next) continue
    const x = goal && goal.view === view && goal.head === head ? goal.x : caret.left
    const y = dir === 1 ? r.bottom + lineHeight / 2 : r.top - lineHeight / 2
    const hit = view.posAtCoords({ left: x, top: y })
    if (!hit) return false
    target = hit.pos
    goal = { view, head: target, x }
    break
  }
  if (target === null || target === head) return false
  const doc = view.state.doc
  const anchor = extend ? selection.anchor : target
  const sel = TextSelection.between(doc.resolve(anchor), doc.resolve(target))
  view.dispatch(view.state.tr.setSelection(sel).scrollIntoView())
  return true
}

export const Pagination = Extension.create({
  name: 'pagination',

  addProseMirrorPlugins() {
    return [
      new Plugin<PaginationState>({
        key: paginationKey,
        state: {
          init: () => ({ enabled: false, breaks: [], decorations: DecorationSet.empty }),
          apply(tr: Transaction, prev, _old, state): PaginationState {
            const meta = tr.getMeta(paginationKey) as Meta | undefined
            if (meta) {
              const enabled = meta.enabled ?? prev.enabled
              const breaks = enabled ? (meta.breaks ?? prev.breaks) : []
              if (enabled === prev.enabled && sameBreaks(breaks, prev.breaks)) return prev
              return { enabled, breaks, decorations: buildDecorations(state, breaks) }
            }
            if (!tr.docChanged || prev.breaks.length === 0) return prev
            // Until the recount, the spacers ride along with the text.
            const decorations = prev.decorations.map(tr.mapping, tr.doc)
            const breaks = prev.breaks.map((b) => ({ ...b, pos: tr.mapping.map(b.pos, -1) }))
            return { enabled: prev.enabled, breaks, decorations }
          }
        },
        props: {
          decorations: (state) => paginationKey.getState(state)?.decorations,
          handleKeyDown: (view, event) => {
            if (!paginationKey.getState(view.state)?.enabled) return false
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return false
            if (event.ctrlKey || event.metaKey || event.altKey) return false
            return crossPageGap(view, event.key === 'ArrowDown' ? 1 : -1, event.shiftKey)
          }
        },
        view(view) {
          let timer: ReturnType<typeof setTimeout> | null = null
          let lastWidth = 0
          const schedule = (delay: number): void => {
            if (timer) clearTimeout(timer)
            timer = setTimeout(() => {
              timer = null
              if (!view.isDestroyed) recountPages(view)
            }, delay)
          }
          // A width change (window, panels, page width setting) rewraps lines.
          const ro = new ResizeObserver((entries) => {
            const width = entries[0]?.contentRect.width ?? 0
            if (Math.abs(width - lastWidth) < 0.5) return
            lastWidth = width
            if (paginationKey.getState(view.state)?.enabled) schedule(60)
          })
          ro.observe(view.dom)
          return {
            update(v, prevState) {
              const now = paginationKey.getState(v.state)
              const before = paginationKey.getState(prevState)
              if (now?.enabled && !before?.enabled) schedule(0)
              else if (!now?.enabled && before?.enabled) schedule(0)
              else if (now?.enabled && v.state.doc !== prevState.doc) schedule(RECOUNT_DELAY)
            },
            destroy() {
              if (timer) clearTimeout(timer)
              ro.disconnect()
            }
          }
        }
      })
    ]
  }
})

const pendingRecounts = new WeakMap<EditorView, ReturnType<typeof setTimeout>>()

/**
 * Recount soon, if the page view is on — for layout changes the document does
 * not see, such as a picture finishing loading.
 */
export function scheduleRecount(view: EditorView): void {
  if (!paginationKey.getState(view.state)?.enabled) return
  const prev = pendingRecounts.get(view)
  if (prev) clearTimeout(prev)
  pendingRecounts.set(
    view,
    setTimeout(() => {
      pendingRecounts.delete(view)
      if (!view.isDestroyed) recountPages(view)
    }, 60)
  )
}

/**
 * Turn the page view on or off for an editor. `now`: lay the pages out
 * before returning instead of on the next tick (a chapter being opened, whose
 * scroll offset is restored right after).
 */
export function setPagination(view: EditorView, enabled: boolean, now = false): void {
  const st = paginationKey.getState(view.state)
  if (!st || st.enabled === enabled) {
    // Same mode — the layout may still have changed (font, size): recount.
    if (st?.enabled) recountPages(view)
    return
  }
  view.dispatch(view.state.tr.setMeta(paginationKey, { enabled }))
  if (now && enabled) recountPages(view)
}
