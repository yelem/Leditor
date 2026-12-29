import type { Content, Editor } from '@tiptap/core'
import { createDocument } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { AllSelection, EditorState, NodeSelection, Selection, TextSelection } from '@tiptap/pm/state'
import { type StepMap, Step } from '@tiptap/pm/transform'

/**
 * TipTap turns stored content it does not know (made by a later version, or
 * damaged) into an empty document, which the next save would write over the
 * chapter. Here it is an error.
 */
export function parseContent(editor: Editor, content: Content): PMNode {
  if (typeof content === 'string') return createDocument(content, editor.schema, editor.options.parseOptions)
  const doc = editor.schema.nodeFromJSON(content)
  if (doc.type !== editor.schema.topNodeType) throw new RangeError('Not a document')
  return doc
}

const HISTORY_LIMIT = 30
/** What can be undone in the chapters left, the latest last. */
const histories = new Map<string, EditorState>()
const historyKey = (path: string, docId: string): string => `${path}
${docId}`

/** Keep what can be undone in a chapter that is being left. */
export function rememberHistory(path: string, docId: string, state: EditorState): void {
  const key = historyKey(path, docId)
  histories.delete(key)
  // Of all the plugins only the history: the rest starts anew.
  const plugin = state.plugins.find((p) => (p as unknown as { key: string }).key.startsWith('history$'))
  if (!plugin) return
  histories.set(key, state.reconfigure({ plugins: [plugin] }))
  if (histories.size > HISTORY_LIMIT) histories.delete(histories.keys().next().value as string)
}

export const recallHistory = (path: string, docId: string): EditorState | null =>
  histories.get(historyKey(path, docId)) ?? null

/** The inside of prosemirror-history, which has no way to carry a history over. */
interface HistoryItem {
  map: StepMap
  step?: Step
  selection?: unknown
  mirrorOffset?: number
}
interface HistoryItems {
  forEach(f: (item: HistoryItem) => void): void
  slice(from: number, to: number): HistoryItems
  append(items: HistoryItem[]): HistoryItems
}
interface HistoryBranch {
  items: HistoryItems
  eventCount: number
}
interface History {
  done: HistoryBranch
  undone: HistoryBranch
}
type Make<T> = new (...args: unknown[]) => T

/**
 * The history of `kept`, in the terms of `state`. An editor made anew (after
 * the canvas, say) has its own schema, and steps of another one do not fit it.
 * Null when the texts differ: a history fits only the text it was made with.
 */
function carryHistory(kept: EditorState, state: EditorState): EditorState | null {
  const { schema } = state
  const history = (kept as unknown as { history$?: History }).history$
  if (!history) return null
  const branch = ({ items, eventCount, constructor }: HistoryBranch): HistoryBranch => {
    const list: HistoryItem[] = []
    items.forEach((item) => {
      const step = item.step && Step.fromJSON(schema, item.step.toJSON())
      list.push(new (item.constructor as Make<HistoryItem>)(item.map, step, item.selection, item.mirrorOffset))
    })
    return new (constructor as unknown as Make<HistoryBranch>)(items.slice(0, 0).append(list), eventCount)
  }
  try {
    if (!schema.nodeFromJSON(kept.doc.toJSON()).eq(state.doc)) return null
    const historyState = new (history.constructor as Make<History>)(
      branch(history.done),
      branch(history.undone),
      null,
      0,
      -1
    )
    return state.apply(state.tr.setMeta('history$', { historyState }))
  } catch {
    return null
  }
}

const epochs = new WeakMap<Editor, number>()
/** Changes when the editor is given another text: what was begun in the one before is not for this one. */
export const contentEpoch = (editor: Editor): number => epochs.get(editor) ?? 0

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
  selection?: { type: string; anchor: number; head: number } | null,
  history?: EditorState | null
): void {
  epochs.set(editor, contentEpoch(editor) + 1)
  const doc = parseContent(editor, content)
  const fresh = EditorState.create({
    doc,
    plugins: editor.state.plugins,
    selection: restoreSelection(doc, selection)
  })
  editor.view.updateState((history && carryHistory(history, fresh)) || fresh)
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
