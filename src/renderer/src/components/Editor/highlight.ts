import type { Editor } from '@tiptap/react'
import { Highlight } from '@tiptap/extension-highlight'
import type { PaletteColor } from '@shared/canvas-types'

/** Marker colors besides the default one, which is the accent of the interface. */
export const HIGHLIGHT_COLORS = [
  'yellow',
  'orange',
  'red',
  'pink',
  'purple',
  'blue',
  'teal',
  'green',
  'gray'
] as const satisfies readonly PaletteColor[]
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number]

/** A known color, or null (the default): the value comes from files and pastes. */
export const highlightColor = (raw: unknown): HighlightColor | null =>
  HIGHLIGHT_COLORS.find((c) => c === raw) ?? null

const LAST_KEY = 'book-editor.highlightColor'

/** The color chosen last: the button and the shortcut mark with it. */
export const lastHighlight = (): HighlightColor | null => highlightColor(localStorage.getItem(LAST_KEY))

export function rememberHighlight(color: HighlightColor | null): void {
  if (color) localStorage.setItem(LAST_KEY, color)
  else localStorage.removeItem(LAST_KEY)
}

/** Mark with the last color; text already marked with it is cleared. */
export const toggleLastHighlight = (editor: Editor): boolean =>
  editor.chain().focus().toggleMark('highlight', { color: lastHighlight() }).run()

/**
 * Mark the selection with a color; `undefined` removes the marker. With just
 * the caret inside marked text, all of that marked text changes.
 */
export function applyHighlight(editor: Editor, color: HighlightColor | null | undefined): void {
  const { empty, from } = editor.state.selection
  const whole = empty && editor.isActive('highlight')
  const chain = editor.chain().focus()
  if (whole) chain.extendMarkRange('highlight')
  if (color === undefined) chain.unsetMark('highlight')
  else chain.setMark('highlight', { color })
  if (whole) chain.setTextSelection(from)
  chain.run()
}

/**
 * The marker with a color, kept by name: each theme has its own shade of it,
 * and only names from the list get in from a file or a paste.
 */
export const ColorHighlight = Highlight.extend({
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el: HTMLElement) => highlightColor(el.getAttribute('data-color')),
        renderHTML: (attrs: Record<string, unknown>) => {
          const color = highlightColor(attrs.color)
          return color ? { 'data-color': color } : {}
        }
      }
    }
  },

  addKeyboardShortcuts() {
    return { 'Mod-Shift-h': () => toggleLastHighlight(this.editor as Editor) }
  }
})
