/**
 * Proofreading edits that change nothing.
 *
 * Models asked for a JSON list of errors sometimes also list fragments they
 * checked and found fine: the "suggestion" repeats the original, and the
 * reason says there is no error. Shown as tracked changes they look like edits
 * and waste the author's time, so they are dropped — in main, right after the
 * reply is parsed, and again in the editor against the real document text.
 */

/**
 * Canonicalize one character for fuzzy edit matching: typographic
 * quotes/dashes/spaces map to plain ones. The mapping is 1:1 (length is
 * preserved), so positions in the normalized string match the original.
 */
export function normalizeChar(ch: string): string {
  if ('«»„“”‹›"˝'.includes(ch)) return '"'
  if ("‘’‚'´`".includes(ch)) return "'"
  if ('—–−‑-'.includes(ch)) return '-'
  if (/\s/.test(ch)) return ' '
  return ch
}

/**
 * Normalize a fragment from the model: first collapse "..." into "…" (the
 * ellipsis is one character in the text due to typography), then per char.
 */
export function normalizeFragment(s: string): string {
  return Array.from(s.replace(/\.{3}/g, '…')).map(normalizeChar).join('')
}

/**
 * Fragments that are the same text: only Unicode form, spaces at the ends (a
 * model adds and loses them) and a typed "..." for "…" are ignored. Quotes and
 * dashes are NOT unified here — "Он - врач" → "Он — врач" and "" → «» are real
 * corrections, and so are fewer spaces between words.
 */
export function sameFragment(a: string, b: string): boolean {
  const canon = (s: string): string =>
    s.normalize('NFC').replace(/\.{3}/g, '…').replace(/\s+/g, ' ').trim()
  if (canon(a) !== canon(b)) return false
  const spaces = (s: string): number => s.trim().match(/[^\S\n]/g)?.length ?? 0
  return a.includes('\n') || spaces(b) >= spaces(a)
}

/**
 * Reasons that say outright that the fragment has no error. Anchored on word
 * starts so "неверно" / "некорректно" / "incorrect" never match.
 */
const NO_ERROR_REASON = new RegExp(
  [
    // ru
    '(?:^|[^а-яё])(?:ошибк[аи]\\s+нет|ошибок\\s+нет|нет\\s+ошиб|без\\s+ошибок|ошибок\\s+не\\s+(?:найдено|обнаружено)|ошибки\\s+не\\s+(?:найдено|обнаружено|выявлено))',
    '(?:^|[^а-яё])(?:всё|все)\\s+(?:верно|правильно|корректно)',
    '(?:^|[^а-яё])(?:написано|указано|употреблено|оформлено)\\s+(?:верно|правильно|корректно)',
    '(?:^|[^а-яё])исправлений\\s+не\\s+требуется',
    '(?:^|[^а-яё])(?:правка|изменени[ея])\\s+не\\s+(?:нужн|требу)',
    // uk
    '(?:^|[^а-яіїєґ])(?:помилк[аи]\\s+немає|помилок\\s+немає|без\\s+помилок|немає\\s+помил)',
    '(?:^|[^а-яіїєґ])(?:усе|все)\\s+(?:правильно|вірно|коректно)',
    // en
    '\\bno\\s+(?:errors?|mistakes?|issues?|changes?\\s+(?:needed|required))\\b',
    '\\b(?:already|is|was)\\s+correct\\b',
    '\\bcorrect\\s+as\\s+(?:is|written)\\b',
    '\\bnot\\s+an?\\s+error\\b'
  ].join('|'),
  'iu'
)

export function isNoErrorReason(reason: string): boolean {
  return NO_ERROR_REASON.test(reason.toLowerCase())
}

/** An edit worth showing: it changes the text and does not deny being an error. */
export function isRealEdit(edit: { original: string; suggestion: string; reason?: string }): boolean {
  if (!edit.original.trim()) return false
  if (sameFragment(edit.original, edit.suggestion)) return false
  if (edit.reason && isNoErrorReason(edit.reason)) return false
  return true
}
