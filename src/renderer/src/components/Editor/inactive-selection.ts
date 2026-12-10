import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'

/**
 * Keeps a selection visible while the focus is elsewhere — in the chapter
 * tree, the palette, a panel — the way word processors grey it out.
 *
 * The browser paints only the focused element's selection. Coming back to a
 * chapter from the tree restored its selection in the editor, but nothing
 * showed it, so it looked lost, and the next click into the text replaced it.
 */
const key = new PluginKey<boolean>('inactive-selection')

class FocusWatch {
  constructor(private readonly view: EditorView) {
    view.dom.addEventListener('focus', this.sync)
    view.dom.addEventListener('blur', this.sync)
    // A new state (another chapter) starts as "not focused": correct it.
    this.update()
  }

  update(): void {
    if (key.getState(this.view.state) !== this.view.hasFocus()) queueMicrotask(this.sync)
  }

  destroy(): void {
    this.view.dom.removeEventListener('focus', this.sync)
    this.view.dom.removeEventListener('blur', this.sync)
  }

  private sync = (): void => {
    const { view } = this
    if (view.isDestroyed) return
    const focused = view.hasFocus()
    if (key.getState(view.state) === focused) return
    view.dispatch(view.state.tr.setMeta(key, focused).setMeta('addToHistory', false))
  }
}

export const InactiveSelection = Extension.create({
  name: 'inactiveSelection',
  addProseMirrorPlugins() {
    return [
      new Plugin<boolean>({
        key,
        state: {
          init: () => false,
          apply: (tr, focused) => {
            const meta = tr.getMeta(key) as boolean | undefined
            return meta === undefined ? focused : meta
          }
        },
        view: (view) => new FocusWatch(view),
        props: {
          decorations(state: EditorState) {
            const { selection } = state
            if (key.getState(state) || selection.empty) return null
            return DecorationSet.create(state.doc, [
              Decoration.inline(selection.from, selection.to, { class: 'is-inactive-selection' })
            ])
          }
        }
      })
    ]
  }
})
