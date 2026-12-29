import type { ProseMirrorNode } from '@shared/project-types'

/**
 * What every importer produces: a flat list of editor blocks, not yet split
 * into chapters.
 *
 * Differences from what is stored in a project, all resolved by split.ts and
 * finish.ts:
 * - headings are top-level blocks with a level of any depth (1 and up);
 * - a picture's src is `import:<key>` into `images`;
 * - a footnote reference is a text node with a `noteRef` mark, its text is in
 *   `notes`;
 * - a paragraph whose first line is indented has `attrs.indent`.
 */
export type Block = ProseMirrorNode

export interface ParsedFile {
  /** File name without its extension. */
  name: string
  /** Title the file itself gives, '' when none. */
  title: string
  blocks: Block[]
  images: Map<string, Blob>
  notes: Map<string, Block[]>
  /** Text files only: the encoding the text was read in. */
  encoding?: string
  /** Pages the book lists that are not in the file, or cannot be read. */
  missing?: number
}

/** Why a file cannot be imported; the dialog words it for the user. */
export type ImportErrorCode = 'unsupported' | 'damaged' | 'protected' | 'empty' | 'tooBig' | 'oldWord'

export class ImportError extends Error {
  constructor(public code: ImportErrorCode) {
    super(code)
  }
}

export type MarkName =
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strike'
  | 'code'
  | 'superscript'
  | 'subscript'

export type Marks = Partial<Record<MarkName, boolean>> & {
  href?: string
  /** true: the default marker color. */
  highlight?: string | true
  noteRef?: string
}

type Entry =
  | { text: string; marks: Marks }
  | { br: true }
  | { image: string; alt: string; width: number | null }

export type Align = 'center' | 'right' | null

const MARK_ORDER: MarkName[] = ['bold', 'italic', 'underline', 'strike', 'superscript', 'subscript']

/** Only web and mail links are kept: anchors and file paths mean nothing here. */
function webHref(href: string | undefined): string | null {
  if (!href || href.length > 2000) return null
  try {
    const { protocol } = new URL(href)
    return protocol === 'http:' || protocol === 'https:' || protocol === 'mailto:' ? href : null
  } catch {
    return null
  }
}

function toMarks(m: Marks): NonNullable<ProseMirrorNode['marks']> {
  if (m.noteRef) return [{ type: 'noteRef', attrs: { id: m.noteRef } }]
  const href = webHref(m.href)
  const link = href ? [{ type: 'link', attrs: { href } }] : []
  // The code mark excludes the others.
  if (m.code) return [{ type: 'code' }]
  const out = [...link, ...MARK_ORDER.filter((k) => m[k] && !(k === 'underline' && href)).map((type) => ({ type }))]
  if (m.highlight) out.push({ type: 'highlight', attrs: { color: m.highlight === true ? null : m.highlight } } as never)
  return out
}

/**
 * Characters that are never text: control codes, soft hyphens put in by a
 * converter, byte-order marks, unpaired surrogates.
 */
const JUNK =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000E-\u001F\u007F\u00AD\u200B\uFEFF\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

/** One paragraph being read: text, line breaks and pictures in order. */
export class Inline {
  private entries: Entry[] = []

  text(text: string, marks: Marks = {}): void {
    const clean = text.replace(JUNK, '')
    if (clean) this.entries.push({ text: clean, marks: { ...marks } })
  }

  br(): void {
    this.entries.push({ br: true })
  }

  image(key: string, alt = '', width: number | null = null): void {
    this.entries.push({ image: key, alt, width })
  }

  get isEmpty(): boolean {
    return this.entries.length === 0
  }

  /**
   * The paragraph as blocks: pictures are blocks of their own, so one in the
   * middle splits the text. `make` wraps the text of each part.
   */
  blocks(make: (content: ProseMirrorNode[], indented: boolean) => Block, align: Align = null): Block[] {
    const out: Block[] = []
    let part: Entry[] = []
    let first = true
    const flush = (): void => {
      const { content, indented } = inlineContent(part)
      part = []
      if (content.length > 0) out.push(make(content, indented && first))
      first = false
    }
    for (const e of this.entries) {
      if (!('image' in e)) {
        part.push(e)
        continue
      }
      flush()
      out.push({
        type: 'image',
        attrs: { src: `import:${e.image}`, alt: e.alt, width: e.width, align: align ?? 'center' }
      })
    }
    flush()
    return out
  }
}

/** Text with runs of spaces collapsed and the ends trimmed, as nodes. */
function inlineContent(entries: Entry[]): { content: ProseMirrorNode[]; indented: boolean } {
  const lead = entries.find((e) => 'text' in e)
  const indented = lead !== undefined && 'text' in lead && /^(?:\t|[ \u00a0]{3,}|\u2003)/.test(lead.text)
  const nodes: ProseMirrorNode[] = []
  let gap = true
  for (const e of entries) {
    if ('br' in e) {
      nodes.push({ type: 'hardBreak' })
      gap = true
      continue
    }
    if (!('text' in e)) continue
    let text = e.text.replace(/[ \t\r\n\f\v]+/g, ' ')
    if (gap) text = text.replace(/^[ \u00a0\u2003]+/, '')
    if (!text) continue
    gap = text.endsWith(' ')
    const marks = toMarks(e.marks)
    const last = nodes[nodes.length - 1]
    if (last?.text !== undefined && JSON.stringify(last.marks ?? []) === JSON.stringify(marks)) last.text += text
    else nodes.push({ type: 'text', text, ...(marks.length > 0 ? { marks } : {}) })
  }
  // Trailing spaces and breaks.
  while (nodes.length > 0) {
    const last = nodes[nodes.length - 1]
    if (last.text !== undefined) {
      last.text = last.text.replace(/[ \u00a0]+$/, '')
      if (last.text) break
    }
    nodes.pop()
  }
  while (nodes[0]?.type === 'hardBreak') nodes.shift()
  return { content: nodes, indented }
}

export function paragraph(content: ProseMirrorNode[], align: Align = null, indent = false): Block {
  const attrs: Record<string, unknown> = {}
  if (align) attrs.textAlign = align
  if (indent && !align) attrs.indent = true
  return { type: 'paragraph', ...(Object.keys(attrs).length > 0 ? { attrs } : {}), content }
}

/** Level of a subheading: never the start of a chapter. */
export const SUBHEADING = 20

export const heading = (level: number, content: ProseMirrorNode[]): Block => ({
  type: 'heading',
  attrs: { level: Math.max(1, Math.round(level)) },
  content
})

/** A heading from plain text. */
export const titleHeading = (level: number, text: string): Block =>
  heading(level, [{ type: 'text', text }])

/** Text of a block, line breaks as spaces. */
export function blockText(node: Block): string {
  const parts: string[] = []
  const walk = (n: ProseMirrorNode): void => {
    if (n.marks?.some((m) => m.type === 'noteRef')) return
    if (n.text !== undefined) parts.push(n.text)
    else if (n.type === 'hardBreak') parts.push('\n')
    n.content?.forEach(walk)
  }
  walk(node)
  return parts.join('')
}

/** List items and quotes hold no headings, and an item starts with a paragraph. */
function plainBlocks(blocks: Block[]): Block[] {
  return blocks.map((b) => (b.type === 'heading' ? paragraph(b.content ?? []) : b))
}

export function listItem(blocks: Block[]): Block | null {
  const inner = plainBlocks(blocks)
  if (inner.length === 0) return null
  return {
    type: 'listItem',
    content: inner[0].type === 'paragraph' ? inner : [{ type: 'paragraph' }, ...inner]
  }
}

export function list(ordered: boolean, items: Array<Block | null>, start = 1): Block | null {
  const content = items.filter((i): i is Block => i !== null)
  if (content.length === 0) return null
  return ordered
    ? { type: 'orderedList', attrs: { start }, content }
    : { type: 'bulletList', content }
}

export const quote = (blocks: Block[]): Block[] =>
  blocks.length > 0 ? [{ type: 'blockquote', content: plainBlocks(blocks) }] : []

/**
 * Lists of Word-like formats arrive as single paragraphs with a level. Nested
 * lists are built from runs of them.
 */
export interface ListLine {
  level: number
  ordered: boolean
  blocks: Block[]
}

export function nestList(lines: ListLine[]): Block[] {
  const out: Block[] = []
  let i = 0
  const read = (level: number): Block | null => {
    const { ordered } = lines[i]
    const items: Block[][] = []
    while (i < lines.length && lines[i].level >= level) {
      if (lines[i].level > level && items.length > 0) {
        const inner = read(lines[i].level)
        if (inner) items[items.length - 1].push(inner)
        continue
      }
      if (lines[i].ordered !== ordered) break
      items.push([...lines[i].blocks])
      i++
    }
    return list(ordered, items.map(listItem))
  }
  while (i < lines.length) {
    const block = read(lines[i].level)
    if (block) out.push(block)
  }
  return out
}

/** The editor has no tables: a row of short cells is a line, others keep their paragraphs. */
export function tableRow(cells: Block[][]): Block[] {
  const filled = cells.filter((c) => c.length > 0)
  const short =
    filled.length > 1 &&
    filled.every((c) => c.length === 1 && c[0].type === 'paragraph' && blockText(c[0]).length <= 120)
  if (!short) return filled.flat()
  const content: ProseMirrorNode[] = []
  filled.forEach((c, i) => {
    if (i > 0) content.push({ type: 'text', text: ' | ' })
    content.push(...(c[0].content ?? []))
  })
  return [paragraph(content)]
}
