import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

/** Scroll speed at full pointer distance past the edge, px per frame. */
const MAX_SPEED = 30
/** Pointer distance past the edge (px) that reaches full speed. */
const RAMP = 140

type Zone = 'inside' | 'start' | 'end' | 'up' | 'down' | 'side'

/**
 * Mouse selection past the text, the way word processors do it. The browser
 * alone stops short in two cases:
 *  - above the first line (the page margin, the chapter title) it keeps the
 *    caret at the pointer's column instead of the start of the text, and below
 *    the last line likewise;
 *  - past the top/bottom of the scroll area it scrolls only while the mouse
 *    moves, so holding the pointer still above the page stops the selection;
 *  - beside the text (the desk around the page, the side panels, outside the
 *    window) it stops following the pointer: the selection stays where the
 *    pointer left the text.
 * While the button is held and the pointer is outside the lines, this takes
 * over: it extends the selection to the start/end, to the line beside the
 * pointer, or scrolls continuously (faster the further away the pointer is)
 * and extends to the edge line.
 * Inside the text the browser's own selection is left alone.
 */
class DragSelectView {
  private anchor: number | null = null
  private x = 0
  private y = 0
  private raf = 0

  constructor(private readonly view: EditorView) {
    view.dom.addEventListener('mousedown', this.onDown)
  }

  destroy(): void {
    this.view.dom.removeEventListener('mousedown', this.onDown)
    this.stop()
  }

  private scroller(): HTMLElement | null {
    return this.view.dom.closest<HTMLElement>('.editor__scroll')
  }

  private onDown = (e: MouseEvent): void => {
    // Plain drags only: double/triple-click (word/paragraph) and modified
    // clicks keep the browser's behavior.
    if (e.button !== 0 || e.detail > 1 || e.ctrlKey || e.metaKey || e.altKey) return
    if (!this.view.editable) return
    const hit = this.view.posAtCoords({ left: e.clientX, top: e.clientY })
    if (!hit) return
    this.anchor = e.shiftKey ? this.view.state.selection.anchor : hit.pos
    this.x = e.clientX
    this.y = e.clientY
    window.addEventListener('mousemove', this.onMove, true)
    window.addEventListener('mouseup', this.stop, true)
    window.addEventListener('dragstart', this.stop, true)
    window.addEventListener('blur', this.stop)
  }

  private stop = (): void => {
    this.anchor = null
    cancelAnimationFrame(this.raf)
    this.raf = 0
    window.removeEventListener('mousemove', this.onMove, true)
    window.removeEventListener('mouseup', this.stop, true)
    window.removeEventListener('dragstart', this.stop, true)
    window.removeEventListener('blur', this.stop)
  }

  private onMove = (e: MouseEvent): void => {
    if (!(e.buttons & 1)) {
      this.stop()
      return
    }
    this.x = e.clientX
    this.y = e.clientY
    if (this.zone() === 'inside') return
    // Outside the lines the selection is ours: keep the browser from moving it.
    e.preventDefault()
    this.extend()
    if (!this.raf) this.raf = requestAnimationFrame(this.tick)
  }

  /** Where the pointer is relative to the visible text. */
  private zone(): Zone {
    const scroller = this.scroller()
    if (!scroller) return 'inside'
    const r = scroller.getBoundingClientRect()
    const p = this.view.dom.getBoundingClientRect()
    if (this.y < r.top) return p.top >= r.top ? 'start' : 'up'
    if (this.y > r.bottom) return p.bottom <= r.bottom ? 'end' : 'down'
    if (this.y < p.top) return 'start'
    if (this.y > p.bottom) return 'end'
    if (this.x < p.left || this.x > p.right) return 'side'
    return 'inside'
  }

  /** Each frame while outside: scroll if needed, re-apply the selection. */
  private tick = (): void => {
    this.raf = 0
    if (this.anchor === null) return
    const zone = this.zone()
    if (zone === 'inside') return
    const scroller = this.scroller()
    if (scroller && (zone === 'up' || zone === 'down')) {
      const r = scroller.getBoundingClientRect()
      const dist = zone === 'up' ? r.top - this.y : this.y - r.bottom
      const speed = Math.min(MAX_SPEED, 3 + (dist * MAX_SPEED) / RAMP)
      scroller.scrollTop += zone === 'up' ? -speed : speed
    }
    this.extend()
    this.raf = requestAnimationFrame(this.tick)
  }

  private extend(): void {
    const { view } = this
    const anchor = this.anchor
    if (anchor === null) return
    const zone = this.zone()
    const doc = view.state.doc
    let head: number | null = null
    if (zone === 'start') head = Selection.atStart(doc).from
    else if (zone === 'end') head = Selection.atEnd(doc).to
    else {
      // Beside the text: the line at the pointer's height, from its start
      // (pointer on the left) or to its end (on the right). Past the top or
      // bottom: the line at the edge of the visible area, under the pointer's
      // column.
      const scroller = this.scroller()
      if (!scroller) return
      const r = scroller.getBoundingClientRect()
      const p = view.dom.getBoundingClientRect()
      const left = Math.min(Math.max(this.x, p.left + 1), p.right - 1)
      const top = zone === 'up' ? r.top + 2 : zone === 'down' ? r.bottom - 2 : this.y
      head = view.posAtCoords({ left, top })?.pos ?? null
    }
    if (head === null) return
    const anchorPos = Math.min(anchor, doc.content.size)
    const sel = view.state.selection
    if (sel.anchor === anchorPos && sel.head === head) return
    const next = TextSelection.between(doc.resolve(anchorPos), doc.resolve(head))
    // Marked as the mouse's, like ProseMirror's own: typewriter mode leaves it.
    view.dispatch(view.state.tr.setSelection(next).setMeta('pointer', true))
  }
}

export const DragSelect = Extension.create({
  name: 'dragSelect',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('drag-select'),
        view: (view) => new DragSelectView(view)
      })
    ]
  }
})
