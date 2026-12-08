import type { Content, Editor } from '@tiptap/core'
import { createDocument } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { AllSelection, EditorState, NodeSelection, Selection, TextSelection } from '@tiptap/pm/state'

/**
 * Show another text (chapter, chapter note) in an existing editor as if the
 * editor were new: fresh undo history, plugin state rebuilt, the caret where
 * it was last left in that text (`selection`) or at the start.
 *
 * `setContent` is an ordinary edit of the open text: the undo history of the
 * previous chapter stayed, so Ctrl+Z right after switching put that chapter's
 * text into this one (and autosave then wrote it to the wrong file); the old
 * selection was carried over to the same positions of the new text, so a
 * selection seemed to appear in every chapter.
 */
export function resetEditorContent(
  editor: Editor,
  content: Content,
  selection?: { type: string; anchor: number; head: number } | null
): void {
  const doc = createDocument(content, editor.schema, editor.options.parseOptions)
  const state = EditorState.create({
    doc,
    plugins: editor.state.plugins,
    selection: restoreSelection(doc, selection)
  })
  editor.view.updateState(state)
  // updateState bypasses dispatch: let state subscribers (toolbar, counters)
  // see the new text with a no-op transaction that is not an edit.
  editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false).setMeta('preventUpdate', true))
}

/**
 * A remembered selection in a (possibly changed) text: clamped into range,
 * moved to the nearest valid position; the start when there is none.
 */
function restoreSelection(
  doc: PMNode,
  saved: { type: string; anchor: number; head: number } | null | undefined
): Selection {
  if (!saved) return TextSelection.atStart(doc)
  const size = doc.content.size
  const clamp = (n: number): number => Math.max(0, Math.min(size, n))
  try {
    if (saved.type === 'all') return new AllSelection(doc)
    if (saved.type === 'node') {
      const node = doc.nodeAt(clamp(saved.anchor))
      if (node && NodeSelection.isSelectable(node)) return NodeSelection.create(doc, clamp(saved.anchor))
    }
    return TextSelection.between(doc.resolve(clamp(saved.anchor)), doc.resolve(clamp(saved.head)))
  } catch {
    return TextSelection.atStart(doc)
  }
}
