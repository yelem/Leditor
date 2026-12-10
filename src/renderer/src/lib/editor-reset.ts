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
  // ProseMirror puts its selection into the page only while it has the focus.
  // Switched from the chapter tree, the browser kept the previous chapter's
  // selection on the editor's root element (which stays), cut down to the new
  // text: in an empty chapter, a caret-sized block over the placeholder.
  const dom = editor.view.dom
  const domSel = dom.ownerDocument.getSelection()
  if (domSel && domSel.rangeCount && dom.contains(domSel.anchorNode)) {
    if (editor.view.hasFocus()) editor.view.dispatch(editor.state.tr.setSelection(editor.state.selection))
    else domSel.removeAllRanges()
  }
  // updateState bypasses dispatch: let state subscribers (toolbar, counters)
  // see the new text with a no-op transaction that is not an edit.
  editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false).setMeta('preventUpdate', true))
}

/**
 * A remembered selection in a (possibly changed) text: clamped into range,
 * moved to the nearest valid position; the start when there is none. One
 * that no longer holds anything (the text was emptied) becomes a caret.
 */
function restoreSelection(
  doc: PMNode,
  saved: { type: string; anchor: number; head: number } | null | undefined
): Selection {
  const sel = savedSelection(doc, saved)
  return sel.empty || holdsContent(doc, sel.from, sel.to) ? sel : TextSelection.near(sel.$head)
}

/** Any text or other content (a picture, a rule) between two positions. */
function holdsContent(doc: PMNode, from: number, to: number): boolean {
  let found = false
  doc.nodesBetween(from, to, (node) => {
    if (found) return false
    if ((node.isText && node.text) || (node.isLeaf && !node.isText)) found = true
    return !found
  })
  return found
}

function savedSelection(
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
