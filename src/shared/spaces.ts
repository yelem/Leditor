/**
 * Spaces that are too many or missing. Found by the program itself: a model
 * hardly sees them, and quotes the text without them.
 */

export interface SpaceEdit {
  /** Indexes into the text, `to` exclusive; the same for a space to be put in. */
  from: number
  to: number
  suggestion: string
}

/** "Booking.Com", "www.Site.Com", "iPhone.App": the full stop is part of a name. */
function isName(text: string, at: number): boolean {
  const before = /\S*$/.exec(text.slice(Math.max(0, at - 60), at))?.[0] ?? ''
  const after = text.slice(at + 1, at + 8)
  return (
    /(?:^|\P{L})www$|www\.|\/\/|@/iu.test(before) ||
    /\p{Ll}\p{Lu}/u.test(before) ||
    /^(?:com|net|org|app|docx?|txt|pdf|epub|jpe?g|png|html?)(?!\p{L})/iu.test(after)
  )
}

/**
 * `text`: paragraphs end with a line break, NO_EDIT (edit-locate.ts) stands where nothing may be
 * touched. Spaces a paragraph begins with stay: they may be its indent.
 * `missing`: also a space that is not there after a comma or a full stop.
 */
export function findSpaces(text: string, missing: boolean): SpaceEdit[] {
  const edits: SpaceEdit[] = []
  for (const m of text.matchAll(/[ \u00a0]+/g)) {
    const from = m.index
    const to = from + m[0].length
    const before = text[from - 1]
    if (before === undefined || before === '\n') continue
    const rest = text.slice(to, to + 2)
    // ". . ." is an ellipsis too: its full stops stand apart on purpose.
    if (rest[0] === '.' && (/[.\u2026][ \u00a0]*$/.test(text.slice(0, from)) || /^[ \u00a0]\./.test(text.slice(to + 1)))) continue
    // At the end of a paragraph, and before a comma or a full stop that ends
    // something ("… .5" and " ...but" are left alone).
    const none = rest === '' || rest[0] === '\n' || /^[,.](?:[\s»”")]|$)/.test(rest)
    if (none) edits.push({ from, to, suggestion: '' })
    else if (to - from > 1) edits.push({ from: from + 1, to, suggestion: '' })
  }
  if (missing) {
    // "one,two" and "end.Next"; not "3,5", "e.g." or an address. Chinese and
    // Japanese have letters of no case and marks of their own.
    for (const m of text.matchAll(/(?<=[\p{Lu}\p{Ll}]),(?=[\p{Lu}\p{Ll}])|(?<=\p{Ll}{2})[.!?…](?=\p{Lu}\p{Ll})/gu)) {
      if (m[0] === '.' && isName(text, m.index)) continue
      edits.push({ from: m.index + 1, to: m.index + 1, suggestion: ' ' })
    }
  }
  return edits.sort((a, b) => a.from - b.from)
}
