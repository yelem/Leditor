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
      edits.push({ from: m.index + 1, to: m.index + 1, suggestion: ' ' })
    }
  }
  return edits.sort((a, b) => a.from - b.from)
}
