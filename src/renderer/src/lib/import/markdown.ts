import { fromMarkdown } from 'mdast-util-from-markdown'
import type { Nodes, RootContent } from 'mdast'
import {
  type Block,
  Inline,
  type Marks,
  type ParsedFile,
  heading,
  list,
  listItem,
  paragraph,
  quote
} from './model'
import { decode, detectEncoding } from './encoding'

/** Footnotes ("[^1]: text", the next lines moved in) apart from the text they are written in. */
function takeNotes(source: string): { text: string; notes: Map<string, string> } {
  const notes = new Map<string, string>()
  const text: string[] = []
  let note: string | null = null
  let fence = false
  let blank = false
  for (const line of source.split(/\r?\n/)) {
    if (/^ {0,3}(?:```|~~~)/.test(line)) fence = !fence
    const start = fence ? null : /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*(.*)$/.exec(line)
    if (start) {
      note = start[1]
      notes.set(note, start[2])
    } else if (note !== null && !line.trim()) {
      notes.set(note, `${notes.get(note)}\n`)
      text.push('')
    } else if (note !== null && !fence && (!blank || /^(?: {2,}|\t)/.test(line))) {
      notes.set(note, `${notes.get(note)}\n${line.trim()}`)
    } else {
      note = null
      text.push(line)
    }
    blank = !line.trim()
  }
  return { text: text.join('\n'), notes }
}

export function parseMarkdown(name: string, bytes: Uint8Array): ParsedFile {
  let source = decode(bytes, detectEncoding(bytes)).replace(/^\uFEFF/, '')
  let title = ''
  // The properties some editors keep at the top of a note.
  const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(source)
  if (front && /^\s*[\w-]+\s*:/.test(front[1])) {
    title = /^title\s*:\s*["']?(.*?)["']?\s*$/im.exec(front[1])?.[1] ?? ''
    source = source.slice(front[0].length)
  }

  const { text, notes: noteTexts } = takeNotes(source)

  const inline = (nodes: Nodes[], into: Inline, marks: Marks): void => {
    // Two tildes begin and end what is struck out, if there is a pair of them.
    const strikes = nodes.reduce((sum, n) => sum + (n.type === 'text' ? n.value.split('~~').length - 1 : 0), 0)
    const paired = strikes > 0 && strikes % 2 === 0
    for (const n of nodes) {
      if (n.type === 'text') {
        n.value.split(paired ? '~~' : /(?!)/).forEach((piece, i) => {
          if (i > 0) marks = { ...marks, strike: !marks.strike }
          piece.split(/(\[\^[^\]\s]+\])/).forEach((part) => {
            const id = /^\[\^([^\]\s]+)\]$/.exec(part)?.[1]
            if (id !== undefined && noteTexts.has(id)) into.text('*', { noteRef: id })
            else into.text(part, marks)
          })
        })
      }
      else if (n.type === 'inlineCode') into.text(n.value, { ...marks, code: true })
      else if (n.type === 'break') into.br()
      else if (n.type === 'emphasis') inline(n.children, into, { ...marks, italic: true })
      else if (n.type === 'strong') inline(n.children, into, { ...marks, bold: true })
      else if (n.type === 'link') inline(n.children, into, { ...marks, href: n.url })
      else if (n.type === 'html') {
        if (/^<br\s*\/?>$/i.test(n.value)) into.br()
      } else if ('children' in n) inline(n.children as Nodes[], into, marks)
    }
  }

  const blocks = (nodes: RootContent[]): Block[] =>
    nodes.flatMap((n): Block[] => {
      switch (n.type) {
        case 'heading':
        case 'paragraph': {
          const text = new Inline()
          inline(n.children, text, {})
          return text.blocks((c) => (n.type === 'heading' ? heading(n.depth, c) : paragraph(c)))
        }
        case 'blockquote':
          return quote(blocks(n.children))
        case 'list': {
          const made = list(
            n.ordered === true,
            n.children.map((item) => listItem(blocks(item.children))),
            n.start ?? 1
          )
          return made ? [made] : []
        }
        case 'code':
          return n.value ? [{ type: 'codeBlock', content: [{ type: 'text', text: n.value }] }] : []
        case 'thematicBreak':
          return [{ type: 'horizontalRule' }]
        default:
          return []
      }
    })

  const notes = new Map([...noteTexts].map(([id, note]) => [id, blocks(fromMarkdown(note).children).filter((b) => b.content)]))
  return { name, title, blocks: blocks(fromMarkdown(text).children), images: new Map(), notes }
}
