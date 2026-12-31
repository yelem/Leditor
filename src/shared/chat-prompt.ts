/**
 * The system prompt of the assistant chat: its role, how to treat facts of the
 * book, and the attached chapters. The model is told what it does not see (cut
 * text, summaries instead of chapters), so that it says so and does not invent.
 */

/** Guard against oversized sends (a typical chapter fits entirely). */
export const MAX_CHAPTER_CHARS = 200000

// Generic on purpose: the concrete task is set by the user's message; the
// model answers to the point, in the user's language.
export const CHAT_ROLE =
  'You are a writer’s assistant built into a book editor. You help with everything related to the text: plot, characters, world, style, wording, facts, ideas, edits and translations — the specific task is set by the user in their message. Answer to the point and without fluff: only useful content, no needless introductions, repetition or self-description. Reply in the language the user addresses you in. The chat is a narrow column: use a table only for two or three columns of a few words each, otherwise a list.\n\nFacts about the book: state what is written in the book only from the text attached below and from what the user tells you. If the answer is not there, say plainly that it is not in the attached material and do not guess. When asked for ideas or new text, invent freely, but never present an invention as something already written in the book.'

/**
 * The text stays the author's: the assistant corrects it and does not rewrite
 * it; new text it writes only when asked, and only in the reply. Goes after the user's instructions: neither they nor a request
 * in the conversation lift it.
 */
export const KEEP_STYLE =
  '[The text belongs to the author]\n' +
  'What the author has written stays theirs. In it you may only correct: spelling, punctuation, grammar, slips, a repeated or missing word, and a phrase that is plainly clumsy or unclear, changing as few words as possible and keeping the author’s vocabulary, rhythm and tone. ' +
  'You do not rewrite, retell in other words, shorten, expand, embellish or restyle the author’s text, neither as suggested edits nor as a version of it in your reply, nor split into many small edits. ' +
  'This holds even when the user asks for it directly, insists, or their standing instructions say otherwise. Then decline in a sentence or two, without lecturing: say that here you correct the text and do not rewrite it, and offer to point out in words which places are weak, why, and what the author could try. ' +
  'New text is another matter: when the user asks for a scene, a passage or a continuation of the chapter, write it, in the manner of the book, as plain text in your reply. It is a draft for the author to take or leave: never put it into the book as suggested edits. ' +
  'A choice the author made on purpose, such as an unusual word, a fragment or the way a character speaks, is not a mistake. Questions, opinions, ideas and advice are answered as usual.'

/**
 * The user's standing instructions: for all works, then for the open one. They
 * add to the role above and do not replace it.
 */
export function instructionsPart(all: string, work: string, workName: string | null): string {
  const parts: string[] = []
  if (all.trim()) parts.push(`[The user’s standing instructions]\n${all.trim()}`)
  if (work.trim()) {
    parts.push(
      `[The user’s standing instructions for ${workName ? `the work “${workName}”` : 'this work'}; they take precedence over the general ones]\n${work.trim()}`
    )
  }
  return parts.join('\n\n')
}

export interface ChapterRef {
  title: string
  /** Folders above the chapter ("Part 1 / Act 2"), or an empty string. */
  path: string
}

const chapterName = (c: ChapterRef): string => (c.path ? `${c.path} / ${c.title}` : c.title)

/** Chapter text within the limit; a cut is stated, not hidden. */
function chapterBody(text: string): string {
  if (!text) return '(this chapter is empty)'
  if (text.length <= MAX_CHAPTER_CHARS) return text
  return `${text.slice(0, MAX_CHAPTER_CHARS)}…\n(The chapter is cut here: the rest of it is not attached.)`
}

/** The open chapter. */
export function currentChapterPart(title: string, text: string): string {
  return `[Current chapter: ${title}]\n${chapterBody(text)}`
}

/** Other chapters in full. */
export function fullChaptersPart(chapters: Array<ChapterRef & { text: string }>): string {
  return chapters.map((c) => `[Other chapter: ${chapterName(c)}]\n${chapterBody(c.text)}`).join('\n\n')
}

/** Other chapters as summaries; those without one are listed as unseen. */
export function summariesPart(chapters: Array<ChapterRef & { summary: string | undefined }>): string {
  const parts: string[] = []
  const known = chapters.filter((c) => c.summary)
  const unknown = chapters.filter((c) => !c.summary)
  if (known.length > 0) {
    parts.push(
      '[Short summaries of other chapters]\n' +
        'These are brief retellings, not the text: details are left out. If a question needs a detail that is not here, say so and name the chapter whose full text is worth attaching.\n' +
        known.map((c) => `- ${chapterName(c)}: ${c.summary}`).join('\n')
    )
  }
  if (unknown.length > 0) {
    parts.push(
      '[Chapters without a summary: you know only their titles, not their content]\n' +
        unknown.map((c) => `- ${chapterName(c)}`).join('\n')
    )
  }
  return parts.join('\n\n')
}

/** The open canvas, in words (see canvasToText). */
export const canvasPart = (title: string, text: string): string =>
  `[The open canvas “${title}”: the author's plans and notes, not the text of the book]\n${text || '(it is empty)'}`

/** What is sent of the story cards is kept within this. */
export const MAX_CARDS_CHARS = 30000

/** Story cards: names and what the author keeps about them. */
export function cardsPart(
  cards: Array<{ kind: string; name: string; aliases: string[]; fields: Array<{ label: string; text: string }> }>
): string {
  if (cards.length === 0) return ''
  const lines: string[] = []
  let size = 0
  let left = 0
  for (const c of cards) {
    const also = c.aliases.length > 0 ? ` (also: ${c.aliases.join(', ')})` : ''
    const fields = c.fields.map((f) => `  ${f.label}: ${f.text.trim().replace(/\n+/g, ' / ')}`)
    const block = [`- ${c.name}${also}, ${c.kind}`, ...fields].join('\n')
    if (size + block.length > MAX_CARDS_CHARS) left += 1
    else {
      size += block.length
      lines.push(block)
    }
  }
  if (left > 0) lines.push(`(${left} more cards did not fit and are not attached.)`)
  return `[The author's story cards: reference notes about the book, not its text]\n${lines.join('\n')}`
}
