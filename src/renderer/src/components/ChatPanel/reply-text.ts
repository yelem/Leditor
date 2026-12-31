/**
 * A reply while it is being written: how much of it to show, and how to draw
 * markup that is not finished yet. Pure functions, checked by unit tests.
 */

/** Time in which what has arrived and is not shown yet is caught up with, s. */
const CATCH_UP = 0.5
/** The same once the whole reply is here. */
const CATCH_UP_END = 0.2
/** Never slower than this, characters per second. */
const MIN_SPEED = 45
/** A run of letters longer than this is shown before it ends: Chinese and Japanese have no spaces. */
const LONGEST_WORD = 24

/** How far the reply is written out after `dt` seconds more. */
export function advance(shown: number, arrived: number, dt: number, ended: boolean): number {
  const speed = Math.max(MIN_SPEED, (arrived - shown) / (ended ? CATCH_UP_END : CATCH_UP))
  return Math.min(arrived, shown + speed * dt)
}

/** Whole words only: a word does not grow letter by letter. */
export function wholeWords(text: string, upTo: number, ended: boolean): string {
  const end = Math.floor(upTo)
  if (end >= text.length && ended) return text
  const part = text.slice(0, end)
  if (/\s/.test(text[end] ?? '')) return part
  const start = part.search(/\S*$/)
  return part.length - start > LONGEST_WORD ? part : part.slice(0, start)
}

/**
 * The markdown blocks of a text. Only the last one changes while a reply goes
 * on, the others need not be parsed again. A list with its items, and a code
 * block with empty lines in it, stay whole.
 */
export function splitBlocks(text: string): string[] {
  const blocks: string[] = []
  let block: string[] = []
  let fence = false
  let gap = false
  for (const line of text.split('\n')) {
    const starts = gap && !fence && line.trim() !== '' && !/^(\s|[-*+]\s|\d+[.)]\s)/.test(line)
    if (starts) {
      blocks.push(block.join('\n'))
      block = []
    }
    if (/^\s*(```|~~~)/.test(line)) fence = !fence
    gap = line.trim() === ''
    block.push(line)
  }
  if (block.some((l) => l.trim() !== '')) blocks.push(block.join('\n'))
  return blocks
}

const ROW = /^\s*\|/
/** The line under the head of a table. */
const RULE = /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/

/** A table row by row: until it is known to be one, its bars are not shown. */
function wholeRows(block: string): string {
  const lines = block.trimEnd().split('\n')
  if (!ROW.test(lines[lines.length - 1])) return block
  let start = lines.length - 1
  while (start > 0 && ROW.test(lines[start - 1])) start--
  const rows = lines.slice(start)
  // The last line is over when the next one has begun.
  if (rows.length === 1) return lines.slice(0, start).join('\n')
  const cells = (row: string): number => row.match(/\|/g)?.length ?? 0
  if (rows.length === 2 && !(RULE.test(rows[1]) && cells(rows[1]) >= cells(rows[0]))) {
    return /^[\s|:-]*$/.test(rows[1]) ? lines.slice(0, start).join('\n') : block
  }
  const last = rows[rows.length - 1]
  const whole = /\|\s*$/.test(last) && cells(last) >= cells(rows[1])
  if (RULE.test(rows[1]) && rows.length > 2 && !whole) return lines.slice(0, -1).join('\n')
  return block
}

/**
 * The block being written, with its open marks closed: otherwise "**bold"
 * shows its asterisks until the closing ones come, and then jumps.
 */
export function closeMarks(block: string): string {
  if ((block.match(/^\s*(```|~~~)/gm)?.length ?? 0) % 2 === 1) return block
  // The start of a list, a heading or a rule: not known yet which. "-" under
  // a line of text would make a heading of that line.
  let text = wholeRows(block).replace(/(^|\n)[ \t]*(?:[-=*+_#>`~]+|\d+[.)]?)[ \t]*$/, '$1').trimEnd()
  const close = (mark: string, count: number): void => {
    if (count % 2 === 0) return
    text = text.endsWith(mark) ? text.slice(0, -mark.length).trimEnd() : text + mark
  }
  close('`', text.match(/`/g)?.length ?? 0)
  const plain = (): string => text.replace(/`[^`]*`/g, '').replace(/^[ \t]*\*[ \t]/gm, '')
  // One asterisk of a closing pair has come.
  if ((plain().match(/\*\*/g)?.length ?? 0) % 2 === 1 && /[^*\s]\*$/.test(text)) text = text.slice(0, -1)
  // The inner mark is closed first.
  const single = plain().replace(/\*\*/g, '').match(/\*/g)?.length ?? 0
  close('*', single)
  close('**', plain().match(/\*\*/g)?.length ?? 0)
  return text
}
