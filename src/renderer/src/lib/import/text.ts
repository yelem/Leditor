import { type Block, Inline, type ParsedFile, paragraph } from './model'
import { decode, detectEncoding } from './encoding'

/**
 * Whether the lines were cut to a fixed width (old e-library texts): then a
 * paragraph is several lines, and the next starts after an empty line or an
 * indent.
 */
function isHardWrapped(lines: string[]): boolean {
  const full = lines.filter((l) => l.trim())
  if (full.length < 8) return false
  const longest = full.reduce((m, l) => Math.max(m, l.length), 0)
  if (longest > 120 || longest < 40) return false
  // In wrapped text most lines are nearly as long as the longest.
  const near = full.filter((l) => l.length > longest * 0.75).length
  if (near < full.length * 0.45) return false
  // And lines go on from one another: the next one starts with a small letter.
  let joins = 0
  for (let i = 1; i < lines.length; i++) if (lines[i - 1].trim() && /^\s*[a-zа-яёіїєґ]/.test(lines[i])) joins++
  return joins > full.length * 0.2
}

export function parseText(name: string, bytes: Uint8Array, encoding?: string): ParsedFile {
  const enc = encoding ?? detectEncoding(bytes)
  const lines = decode(bytes, enc)
    .replace(/\r\n?|\u2028|\u2029|\u0085/g, '\n')
    .replace(/\f/g, '\n\n')
    .split('\n')

  const paragraphs: string[] = []
  if (isHardWrapped(lines)) {
    const indents = lines.filter((l) => /^(?:\t| {2,})\S/.test(l)).length
    const filled = lines.filter((l) => l.trim()).length
    // Every line indented alike is a margin, not a new paragraph on each.
    const byIndent = indents > 0 && indents < filled * 0.7
    let open = ''
    const close = (): void => {
      if (open.trim()) paragraphs.push(open)
      open = ''
    }
    for (const line of lines) {
      if (!line.trim()) {
        close()
        continue
      }
      if (byIndent && /^(?:\t| {2,})/.test(line)) close()
      if (!open) open = line
      // A word cut at the end of a line; a dash between words keeps its space.
      else if (/[a-zа-яёіїєґ]-$/i.test(open) && /^\s*[a-zа-яёіїєґ]/.test(line)) open = open.slice(0, -1) + line.trim()
      else open += ` ${line.trim()}`
    }
    close()
  } else {
    paragraphs.push(...lines)
  }

  const blocks: Block[] = paragraphs.flatMap((p) => {
    const inline = new Inline()
    inline.text(p.replace(/^ {2,}(?=\S)/, '\t'))
    const made = inline.blocks((content, indented) => paragraph(content, null, indented))
    return made.length > 0 ? made : [{ type: 'paragraph' }]
  })
  return { name, title: '', blocks, images: new Map(), notes: new Map(), encoding: enc }
}
