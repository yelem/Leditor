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

export function parseMarkdown(name: string, bytes: Uint8Array): ParsedFile {
  let source = decode(bytes, detectEncoding(bytes)).replace(/^\uFEFF/, '')
  let title = ''
  // The properties some editors keep at the top of a note.
  const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(source)
  if (front && /^\s*[\w-]+\s*:/.test(front[1])) {
    title = /^title\s*:\s*["']?(.*?)["']?\s*$/im.exec(front[1])?.[1] ?? ''
    source = source.slice(front[0].length)
  }

  const inline = (nodes: Nodes[], into: Inline, marks: Marks): void => {
    for (const n of nodes) {
      if (n.type === 'text') into.text(n.value, marks)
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

  return { name, title, blocks: blocks(fromMarkdown(source).children), images: new Map(), notes: new Map() }
}
