import { Extension, InputRule } from '@tiptap/core'
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import type { TypographySettings } from '@shared/settings-types'
import { DEFAULT_TYPOGRAPHY_SETTINGS } from '@shared/settings-types'

/**
 * Smart typography while typing:
 *   — straight quotes → «guillemets» or „German“ (per setting);
 *   — "--" → "—" (em dash);
 *   — "..." → "…" (ellipsis).
 *
 * The configuration lives in a module-level object: input-rule handlers read
 * it on every trigger, so setting changes apply instantly without recreating
 * the editor.
 */
const config: TypographySettings = { ...DEFAULT_TYPOGRAPHY_SETTINGS }

/** Update the active typography configuration (from global settings). */
export function setTypographyConfig(next: TypographySettings): void {
  config.quotes = next.quotes
  config.dashes = next.dashes
  config.ellipsis = next.ellipsis
  config.capitalizeSentences = next.capitalizeSentences
}

/**
 * Words that end with a period without ending the sentence: "т. е.",
 * "см. рис.", "e.g.". Compared in lower case, without the period.
 */
const ABBREVIATIONS = new Set([
  // Russian / Ukrainian
  'т', 'е', 'д', 'п', 'н', 'э', 'г', 'гг', 'в', 'вв', 'см', 'ср', 'др', 'пр', 'им', 'ул',
  'пер', 'просп', 'стр', 'рис', 'табл', 'гл', 'с', 'ст', 'тыс', 'млн', 'млрд', 'руб',
  'коп', 'грн', 'кг', 'км', 'мин', 'сек', 'ч', 'напр', 'проф', 'доц', 'акад', 'тов',
  'гр', 'обл', 'р', 'о', 'оз', 'изд', 'ред', 'род', 'тис', 'див', 'тощо', 'вул',
  // English
  'e', 'g', 'i', 'etc', 'vs', 'mr', 'mrs', 'ms', 'dr', 'st', 'no', 'vol', 'p', 'pp',
  'fig', 'cf', 'approx', 'jr', 'sr'
])

/**
 * Whether the text before the caret ends a sentence, so the letter typed now
 * starts a new one. The text is the block's content up to the caret.
 *
 * A sentence starts at the beginning of a paragraph, also after an opening
 * dash or quote of dialogue ("— привет", "«привет"), and after ".", "!" or
 * "?" followed by a space, again optionally with an opening quote or bracket.
 * Not after an ellipsis: in prose "…" more often trails off mid-sentence.
 * Not after an abbreviation, an initial or a number ("т. е.", "А. С.", "5.").
 * A dash in dialogue starts a sentence only after a period: "…он. — Домой",
 * but "Куда? — спросил он" keeps the author's words in lower case.
 */
function startsSentence(before: string): boolean {
  // Paragraph start, possibly after a dialogue dash or opening quotes.
  if (/^[\s«„“"'(\[—–-]*$/.test(before)) return true
  const m = /([^\s]*)([.!?])[»"”’)\]]*\s+((?:[«„“"'(\[]|[—–]\s+)*)$/.exec(before)
  if (!m) return false
  // In dialogue a dash after "." opens the next line of speech ("…он. — Домой"),
  // but after "?", "!" or "," the author's words follow ("Куда? — спросил").
  if (/[—–]/.test(m[3])) return m[2] === '.' && !isAbbreviation(m[1])
  if (m[2] !== '.') return true
  return !isAbbreviation(m[1])
}

/** Whether the word before a period is an abbreviation, initial or number. */
function isAbbreviation(raw: string): boolean {
  const word = raw.replace(/^[^\p{L}\p{N}]+/u, '')
  // "1." — a numbered item or a date, "А." — an initial before a surname.
  if (/^\p{N}+$/u.test(word)) return true
  if (/^\p{Lu}$/u.test(word)) return true
  // "т.е." / "и т.д." written without spaces: the last part decides.
  const last = word.split('.').pop() ?? word
  return ABBREVIATIONS.has(last.toLocaleLowerCase())
}

const QUOTE_OPEN: Record<'guillemets' | 'german', string> = {
  guillemets: '«',
  german: '„'
}
const QUOTE_CLOSE: Record<'guillemets' | 'german', string> = {
  guillemets: '»',
  german: '“'
}

/**
 * Insert a typographic quote in place of the typed straight one.
 *
 * The typed input is NOT in the document yet — the input rule fires before
 * insertion, and the rule is responsible for writing it. Details that matter:
 *
 *   • `match.input` is NOT the typed text: tiptap matches against the text of
 *     the paragraph before the caret (up to 500 characters) plus the input,
 *     so `match.input` is that whole run. Writing it back would retype the
 *     paragraph as plain text and strip its bold/italic — the rule may only
 *     touch the typed characters. They are the tail of `match[0]`.
 *   • `range` spans the whole match, and the opening rule matches one leading
 *     context character (a space or a bracket) that is usually already in the
 *     document and must stay. tiptap sets `range.from` to the insertion point
 *     minus the part of the match that is already in the document, so the
 *     typed length is the match length minus that part. The insertion point is
 *     the start of the selection being typed over, or the caret.
 *   • `range.to` is the end of the text being replaced: the caret when nothing
 *     is selected, the end of the selection when the user types over one. The
 *     whole range has to be replaced, otherwise the selected text survives and
 *     the quote is merely appended to it.
 */
function replaceQuote(
  state: import('@tiptap/pm/state').EditorState,
  range: { from: number; to: number },
  match: RegExpMatchArray,
  pick: (style: 'guillemets' | 'german') => string
): void {
  if (config.quotes === 'off') return
  const matched = match[0]
  const sel = state.selection
  const insertAt = sel.to === range.to && sel.from >= range.from ? sel.from : range.to
  let typedLength = matched.length - (insertAt - range.from)
  if (typedLength < 1 || typedLength > matched.length) typedLength = 1
  const from = range.from + matched.length - typedLength
  if (from > range.to) return
  // Everything typed, with the trailing straight quote swapped for the
  // typographic one — the straight quote itself never reaches the document.
  const inserted = matched.slice(matched.length - typedLength, -1) + pick(config.quotes)
  const tr = state.tr
  tr.insertText(inserted, from, range.to)
  // Replacing a non-empty range maps the old selection onto the inserted text,
  // leaving it selected — the next keystroke would wipe it out. Typing must
  // continue after the quote, so place the caret there explicitly.
  //
  // The position is taken from the transaction's own mapping rather than
  // computed as `from + inserted.length`: `insertText` goes through
  // `replaceRange`, which is free to widen or narrow the replaced range (it
  // does when the selection spans block boundaries), and only the mapping
  // knows where the end of the replacement actually landed.
  const after = tr.mapping.map(range.to)
  tr.setSelection(TextSelection.near(tr.doc.resolve(after), -1))
}

/**
 * Put one character in place of several typed ones. Writing goes on in the
 * format of the last of them: bold may have been turned on between two dots.
 */
function replaceTyped(state: EditorState, range: { from: number; to: number }, char: string): void {
  const marks = state.doc.resolve(range.to).marks()
  state.tr.insertText(char, range.from, range.to).ensureMarks(marks)
}

/** What tiptap keeps of the last input rule, until the next change. */
interface AppliedRule {
  /** The rule's own changes; the typed text was already in place before them. */
  transform: Transaction
  /** End of the typed text. */
  to: number
}

function lastRule(state: EditorState): AppliedRule | null {
  for (const plugin of state.plugins) {
    if (!(plugin.spec as { isInputRules?: boolean }).isInputRules) continue
    const applied = plugin.getState(state) as AppliedRule | null
    if (applied) return applied
  }
  return null
}

export const SmartTypography = Extension.create({
  name: 'smartTypography',

  addCommands() {
    return {
      // Backspace right after a replacement: the typed characters come back as
      // they were typed. The command of tiptap writes them anew in the format
      // of the text before them, so a plain quote after a bold word came back
      // bold, and everything typed after it was bold too.
      undoInputRule:
        () =>
        ({ state, tr, dispatch }) => {
          const applied = lastRule(state)
          if (!applied) return false
          if (dispatch) {
            const { steps, docs } = applied.transform
            for (let i = steps.length - 1; i >= 0; i--) tr.step(steps[i].invert(docs[i]))
            tr.setSelection(TextSelection.near(tr.doc.resolve(applied.to), -1))
          }
          return true
        }
    }
  },

  addInputRules() {
    return [
      // A lower-case letter that starts a sentence → upper case. The typed
      // letter is already in the document here, right before `range.to`;
      // only that character is replaced, so its marks are kept, and
      // Backspace right after undoes the change like any input rule.
      new InputRule({
        find: /\p{Ll}$/u,
        handler: ({ state, range, match }) => {
          if (!config.capitalizeSentences) return null
          const letter = match[0]
          const from = range.to - letter.length
          const $pos = state.doc.resolve(from)
          if (!$pos.parent.isTextblock || $pos.parent.type.spec.code) return null
          if (state.doc.textBetween(from, range.to) !== letter) return null
          if ($pos.marks().some((m) => m.type.spec.code)) return null
          const before = $pos.parent.textBetween(0, $pos.parentOffset, undefined, '￼')
          if (!startsSentence(before)) return null
          const upper = letter.toLocaleUpperCase()
          if (upper === letter) return null
          state.tr.insertText(upper, from, range.to)
        }
      }),
      // Em dash: "--" → "—".
      new InputRule({
        find: /--$/,
        handler: ({ state, range }) => {
          if (!config.dashes) return
          replaceTyped(state, range, '—')
        }
      }),
      // Ellipsis: "..." → "…".
      new InputRule({
        find: /\.\.\.$/,
        handler: ({ state, range }) => {
          if (!config.ellipsis) return
          replaceTyped(state, range, '…')
        }
      }),
      // Opening double quote: at the start or after a space/opening character.
      new InputRule({
        find: /(?:^|[\s([{<«„“])"$/,
        handler: ({ state, range, match }) =>
          replaceQuote(state, range, match, (s) => QUOTE_OPEN[s])
      }),
      // Closing double quote: in all other cases.
      new InputRule({
        find: /"$/,
        handler: ({ state, range, match }) =>
          replaceQuote(state, range, match, (s) => QUOTE_CLOSE[s])
      })
    ]
  }
})
