import { Mark, mergeAttributes } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

/**
 * Suggested-edit marks (review mode):
 *  - insertion — a suggested insertion (underlined green);
 *  - deletion  — a suggested deletion (struck through red).
 * The sid attribute links both parts of one edit.
 */

/** An edit of spaces alone has no letters to be seen by: it is coloured stronger. */
function markSpaces(doc: PMNode): DecorationSet {
  const found: Decoration[] = []
  doc.descendants((node, pos) => {
    if (!node.isText || node.text?.trim()) return
    if (node.marks.some((m) => m.type.name === 'insertion' || m.type.name === 'deletion')) {
      found.push(Decoration.inline(pos, pos + node.nodeSize, { class: 'sg-space' }))
    }
  })
  return DecorationSet.create(doc, found)
}

export const InsertionMark = Mark.create({
  name: 'insertion',
  inclusive: false,
  addAttributes() {
    return { sid: { default: null } }
  },
  parseHTML() {
    return [{ tag: 'ins[data-sid]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['ins', mergeAttributes(HTMLAttributes, { class: 'sg-ins' }), 0]
  }
})

export const DeletionMark = Mark.create({
  name: 'deletion',
  inclusive: false,
  addAttributes() {
    return { sid: { default: null } }
  },
  parseHTML() {
    return [{ tag: 'del[data-sid]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['del', mergeAttributes(HTMLAttributes, { class: 'sg-del' }), 0]
  },
  addProseMirrorPlugins() {
    const key = new PluginKey<DecorationSet>('suggested-spaces')
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_, state) => markSpaces(state.doc),
          apply: (tr, now) => (tr.docChanged ? markSpaces(tr.doc) : now)
        },
        props: { decorations: (state) => key.getState(state) }
      })
    ]
  }
})
