import { Extension, InputRule } from '@tiptap/core'
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import type { TypographySettings, UiLanguage } from '@shared/settings-types'
import { DEFAULT_TYPOGRAPHY_SETTINGS } from '@shared/settings-types'

/**
 * Smart typography while typing:
 *   — straight quotes → those of the language, or of the chosen style;
 *   — apostrophes, where the language writes them curly;
 *   — "- " at the start of a paragraph → "— " where dialogue begins so;
 *   — "--" → "—" (em dash);
 *   — "..." → "…" (ellipsis).
 *
 * The configuration lives in a module-level object: input-rule handlers read
 * it on every trigger, so setting changes apply instantly without recreating
 * the editor.
 */
const config: TypographySettings = { ...DEFAULT_TYPOGRAPHY_SETTINGS }

let interfaceLanguage: UiLanguage = 'en'

/** Update the active typography configuration (from global settings). */
export function setTypographyConfig(next: TypographySettings, language: UiLanguage): void {
  interfaceLanguage = language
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
  'e', 'g', 'i', 'etc', 'vs', 'mr', 'mrs', 'ms', 'dr', 'st', 'vol', 'p', 'pp',
  'fig', 'cf', 'approx', 'jr', 'sr', 'prof', 'gen', 'col', 'capt', 'lt', 'sgt', 'rev', 'inc', 'ltd', 'corp', 'co',
  // German / Polish
  'usw', 'bzw', 'ca', 'nr', 'bd', 'evtl', 'ggf', 'vgl', 'geb', 'np', 'nr', 'ul', 'tzw', 'tzn', 'itd', 'itp', 'inż',
  // French / Spanish / Italian / Portuguese
  'mme', 'mlle', 'mm', 'av', 'boul', 'sra', 'srta', 'dra', 'ud', 'uds', 'pág', 'núm', 'sig', 'dott', 'ecc', 'pag'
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
 * So does a question or an exclamation closed by a quote or a bracket ("“Really?”
 * she asked"), and in French one in a line of dialogue ("— Oui ? dit-elle").
 */
export function startsSentence(before: string, language: UiLanguage): boolean {
  // Paragraph start, possibly after a dialogue dash or opening quotes.
  if (/^[\s«„“"'([—–-]*$/.test(before)) return true
  const m = /([^\s]*)([.!?])([»"”“’)\]]*)\s+((?:[«„“"'([]|[—–]\s+)*)$/.exec(before)
  if (!m) return false
  // In dialogue a dash after "." opens the next line of speech ("…он. — Домой"),
  // but after "?", "!" or "," the author's words follow ("Куда? — спросил").
  if (/[—–]/.test(m[4])) return m[2] === '.' && !isAbbreviation(m[1])
  if (m[2] !== '.') return !m[3] && !(language === 'fr' && /^\s*[—–-]/.test(before))
  // A spaced ellipsis, ". . .", trails off as the usual one does.
  if (/\.\s+\.["”»]*\s+$/.test(before)) return false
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
  if (last !== word && /^\p{Lu}$/u.test(last)) return true
  return ABBREVIATIONS.has(last.toLocaleLowerCase())
}

/** Opening and closing quotes of a language. French ones keep a space inside. */
const QUOTES: Record<UiLanguage, [string, string]> = {
  en: ['“', '”'],
  de: ['„', '“'],
  es: ['«', '»'],
  fr: ['«\u00a0', '\u00a0»'],
  it: ['«', '»'],
  ja: ['「', '」'],
  pl: ['„', '”'],
  pt: ['“', '”'],
  ru: ['«', '»'],
  uk: ['«', '»'],
  zh: ['“', '”']
}
/** Languages whose dialogue begins with a dash. */
const DASH_DIALOGUE: UiLanguage[] = ['ru', 'uk', 'pl', 'es', 'fr', 'pt', 'it']
const CURLY_APOSTROPHE: UiLanguage[] = ['en', 'de', 'es', 'fr', 'it', 'pl', 'pt']

/**
 * The language written at a place: told by the script of the last letter
 * before it. Languages of one script cannot be told apart: that of the
 * interface is taken, when it is written in that script.
 */
const languageAt = (state: EditorState, pos: number): UiLanguage => languageOf(letterBefore(state, pos))

function languageOf(letter: string | undefined): UiLanguage {
  if (!letter) return interfaceLanguage
  if (/\p{Script=Cyrillic}/u.test(letter)) return interfaceLanguage === 'uk' ? 'uk' : 'ru'
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(letter)) return 'ja'
  if (/\p{Script=Han}/u.test(letter)) return interfaceLanguage === 'ja' ? 'ja' : 'zh'
  return CURLY_APOSTROPHE.includes(interfaceLanguage) ? interfaceLanguage : 'en'
}

function letterBefore(state: EditorState, pos: number): string | undefined {
  const before = state.doc.textBetween(Math.max(0, pos - 300), pos, ' ')
  return /\p{L}(?=\P{L}*$)/u.exec(before)?.[0]
}

/**
 * The signs of a text put in by a replacement, as they would come out typed.
 * `before`: the text it goes after.
 */
export function typeset(text: string, before: string): string {
  let out = text
  if (config.ellipsis) out = out.replace(/\.\.\./g, '…')
  if (config.dashes) out = out.replace(/--/g, '—')
  if (config.quotes === 'off') return out
  const letter = /\p{L}/u.exec(out)?.[0] ?? /\p{L}(?=\P{L}*$)/u.exec(before)?.[0]
  const quotes = quotesOf(languageOf(letter))
  return out.replace(/["']/g, (sign, at: number) => {
    const last = at > 0 ? out[at - 1] : before.slice(-1)
    const opens = last === '' || /[\s([{<«„“‘「—–]/.test(last)
    if (sign === '"') return quotes[opens ? 0 : 1]
    const curly = config.quotes === 'english' || (config.quotes === 'auto' && CURLY_APOSTROPHE.includes(languageOf(letter)))
    return curly && !opens ? '’' : sign
  })
}

/** The quote still open at a place in its paragraph. */
function openQuote(state: EditorState, pos: number): { pos: number; length: number; char: string } | null {
  const start = state.doc.resolve(pos).start()
  const text = state.doc.textBetween(start, pos, undefined, '\ufffc')
  const open: number[] = []
  for (let i = 0; i < text.length; i++) {
    const closesGerman = text[i] === '“' && text[open[open.length - 1]] === '„'
    if (closesGerman || '»”」'.includes(text[i])) open.pop()
    else if ('«„“「'.includes(text[i])) open.push(i)
  }
  const at = open.pop()
  if (at === undefined) return null
  return { pos: start + at, length: text[at + 1] === '\u00a0' ? 2 : 1, char: text[at] }
}

/**
 * The closing quote goes with the one that was opened. That one was a guess
 * when no letter stood before it: then the words between the two tell the
 * language, and the opening quote is set right too.
 */
function closingQuote(state: EditorState, pos: number, quotes: [string, string]): { close: string; opened?: { from: number; to: number } } {
  const opened = config.quotes === 'auto' ? openQuote(state, pos) : null
  if (!opened || opened.char === quotes[0][0]) return { close: quotes[1] }
  if (!letterBefore(state, opened.pos)) {
    return { close: quotes[1], opened: { from: opened.pos, to: opened.pos + opened.length } }
  }
  const pair = { '«': opened.length === 2 ? '\u00a0»' : '»', '„': '“', '“': '”', '「': '」' }[opened.char]
  return { close: pair ?? quotes[1] }
}

/** The opening and the closing quote to write at a place; null: as typed. */
const quotesAt = (state: EditorState, pos: number): [string, string] | null =>
  config.quotes === 'off' ? null : quotesOf(languageAt(state, pos))

function quotesOf(language: UiLanguage): [string, string] {
  switch (config.quotes) {
    case 'guillemets':
      return ['«', '»']
    case 'german':
      return QUOTES.de
    case 'english':
      return QUOTES.en
    default:
      return QUOTES[language]
  }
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
  side: 0 | 1
): void {
  const quotes = quotesAt(state, range.to)
  if (!quotes) return
  const matched = match[0]
  const sel = state.selection
  const insertAt = sel.to === range.to && sel.from >= range.from ? sel.from : range.to
  let typedLength = matched.length - (insertAt - range.from)
  if (typedLength < 1 || typedLength > matched.length) typedLength = 1
  const from = range.from + matched.length - typedLength
  if (from > range.to) return
  // Everything typed, with the trailing straight quote swapped for the
  // typographic one — the straight quote itself never reaches the document.
  const closing = side === 1 ? closingQuote(state, from, quotes) : null
  const inserted = matched.slice(matched.length - typedLength, -1) + (closing?.close ?? quotes[side])
  const tr = state.tr
  tr.insertText(inserted, from, range.to)
  if (closing?.opened) {
    const { from: a, to: b } = closing.opened
    tr.replaceWith(a, b, state.schema.text(quotes[0], state.doc.nodeAt(a)?.marks))
  }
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
          if (!startsSentence(before, languageAt(state, from))) return null
          const upper = letter.toLocaleUpperCase()
          if (upper === letter) return null
          state.tr.insertText(upper, from, range.to)
        }
      }),
      // An address begins a sentence, but not with a capital.
      new InputRule({
        find: /(?:^|\s)(?:Https?:|Www\.)$/,
        handler: ({ state, range, match }) => {
          if (!config.capitalizeSentences) return null
          const word = match[0].trimStart()
          const from = range.to - word.length
          if (state.doc.textBetween(from, range.to) !== word) return null
          state.tr.insertText(word[0].toLowerCase(), from, from + 1)
        }
      }),
      // "---" on a line of its own stays: a scene break is typed so.
      new InputRule({
        find: /^—-$/,
        handler: ({ state, range }) => {
          if (config.dashes) replaceTyped(state, range, '---')
        }
      }),
      // "* * *" is a scene break too, not a list with an asterisk in it.
      new InputRule({
        find: /^\*$/,
        handler: ({ state, range }) => {
          const $pos = state.doc.resolve(range.to)
          const list = $pos.depth > 2 ? $pos.node(-2) : null
          if (list?.type.name !== 'bulletList' || list.childCount > 1 || $pos.node(-1).childCount > 1) return null
          const from = $pos.before(-2)
          state.tr.replaceWith(from, $pos.after(-2), $pos.parent.type.create($pos.parent.attrs, state.schema.text('* *')))
          state.tr.setSelection(TextSelection.create(state.tr.doc, from + 4))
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
        find: /(?:^|[\s([{<«„“‘「])"$/,
        handler: ({ state, range, match }) =>
          replaceQuote(state, range, match, 0)
      }),
      // Closing double quote: in all other cases, unless nothing is open after
      // a dash or an apostrophe (dell'"Hotel"), or where words have no spaces.
      new InputRule({
        find: /[^]?"$/,
        handler: ({ state, range, match }) => {
          const at = range.from + match[0].length - 1
          const opens =
            (/^['’—–-]/.test(match[0]) || ['ja', 'zh'].includes(languageAt(state, at))) &&
            config.quotes !== 'off' &&
            openQuote(state, at) === null
          replaceQuote(state, range, match, opens ? 0 : 1)
        }
      }),
      // Apostrophe, and in English also a single opening quote.
      new InputRule({
        find: /'$/,
        handler: ({ state, range }) => {
          const chosen = config.quotes === 'english' ? 'en' : config.quotes === 'auto' ? languageAt(state, range.to) : null
          if (!chosen || !CURLY_APOSTROPHE.includes(chosen)) return null
          const at = range.to - 1
          const before = state.doc.textBetween(Math.max(state.doc.resolve(at).start(), at - 1), at, ' ')
          const closes = /^[^\s([{<“‘—–]$/.test(before)
          // One that opened stays straight here, and so does its pair.
          const line = state.doc.textBetween(state.doc.resolve(at).start(), at, undefined, ' ')
          if (closes && chosen !== 'en' && /(?:^|[\s([{<«„“—–])'[^']*$/.test(line)) return null
          if (closes) replaceTyped(state, { from: at, to: range.to }, '’')
          else if (chosen === 'en') replaceTyped(state, { from: at, to: range.to }, '‘')
          else return null
        }
      }),
      // A line of dialogue: "- " → "— ".
      new InputRule({
        find: /^- $/,
        handler: ({ state, range }) => {
          if (!config.dashes || !DASH_DIALOGUE.includes(languageAt(state, range.to))) return null
          if (state.doc.resolve(range.to).parent.type.name !== 'paragraph') return null
          replaceTyped(state, range, '— ')
        }
      }),
      // A dash between words: "Привет, - сказал". In Russian and Ukrainian
      // anywhere, elsewhere in a line of dialogue. Not in "5 - 3".
      new InputRule({
        find: /[^\s\d][ \u00a0]- $/,
        handler: ({ state, range }) => {
          const language = languageAt(state, range.to)
          if (!config.dashes || !DASH_DIALOGUE.includes(language)) return null
          const $to = state.doc.resolve(range.to)
          if (!['ru', 'uk'].includes(language) && !/^(?:—|- )/.test($to.parent.textContent)) return null
          replaceTyped(state, { from: range.to - 2, to: range.to - 1 }, '—')
          // The line began with a hyphen before a letter told the language.
          const start = $to.start()
          if ($to.parent.textContent.startsWith('- ')) state.tr.insertText('—', start, start + 1)
        }
      })
    ]
  }
})
