import {
  type Align,
  type Block,
  ImportError,
  Inline,
  type Marks,
  type ParsedFile,
  SUBHEADING,
  blockText,
  heading,
  paragraph,
  quote,
  tableRow
} from './model'
import { decodeXml } from './encoding'
import { all, attr, base64Bytes, kid, kids, parseXml, pictureBlob } from './xml'
import { joinTitle } from './titles'

/**
 * Many FB2 files around are not well-formed. The HTML parser reads anything;
 * names that mean something in HTML are changed first.
 */
function parseLoose(text: string): Element | null {
  const html = text
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<([\w:-]+)([^<>]*?)\/>/g, '<$1$2></$1>')
    .replace(/<(\/?)(title|image|body|table|tr|td|th|a|p|style|code|sub|sup|head|link)\b/gi, '<$1x-$2')
  return new DOMParser().parseFromString(html, 'text/html').querySelector('fictionbook')
}

const nameOf = (el: Element): string => el.localName.replace(/^x-/, '')

export function parseFb2(name: string, bytes: Uint8Array): ParsedFile {
  const source = decodeXml(bytes)
  const strict = parseXml(source)?.documentElement
  const root = strict && nameOf(strict).toLowerCase() === 'fictionbook' ? strict : parseLoose(source)
  if (!root) throw new ImportError('damaged')

  const child = (el: Element | null | undefined, n: string): Element | null => kid(el, n) ?? kid(el, `x-${n}`)
  const children = (el: Element | null | undefined, n: string): Element[] => [...kids(el, n), ...kids(el, `x-${n}`)]

  const images = new Map<string, Blob>()
  for (const b of all(root, 'binary')) {
    const id = attr(b, 'id')
    const data = id && base64Bytes(b.textContent ?? '')
    const blob = data ? pictureBlob(data, id) : null
    if (id && blob) images.set(id, blob)
  }

  const bodies = children(root, 'body')
  const isNotes = (b: Element): boolean => /^(notes|comments|footnotes)$/i.test(attr(b, 'name') ?? '')
  const noteIds = new Set(
    bodies.filter(isNotes).flatMap((b) => all(b, 'section').map((s) => attr(s, 'id') ?? '')).filter(Boolean)
  )
  const notes = new Map<string, Block[]>()

  const fill = (el: Element, inline: Inline, marks: Marks): void => {
    for (const n of Array.from(el.childNodes)) {
      if (n.nodeType === Node.TEXT_NODE || n.nodeType === Node.CDATA_SECTION_NODE) {
        inline.text((n.nodeValue ?? '').replace(/\s+/g, ' '), marks)
        continue
      }
      if (n.nodeType !== Node.ELEMENT_NODE) continue
      const c = n as Element
      switch (nameOf(c)) {
        case 'strong':
          fill(c, inline, { ...marks, bold: true })
          break
        case 'emphasis':
          fill(c, inline, { ...marks, italic: true })
          break
        case 'strikethrough':
          fill(c, inline, { ...marks, strike: true })
          break
        case 'sup':
          fill(c, inline, { ...marks, superscript: true })
          break
        case 'sub':
          fill(c, inline, { ...marks, subscript: true })
          break
        case 'code':
          fill(c, inline, { ...marks, code: true })
          break
        case 'a': {
          const href = attr(c, 'href') ?? c.getAttribute('l:href') ?? c.getAttribute('xlink:href') ?? ''
          const note = href.replace(/^#/, '')
          if (noteIds.has(note)) inline.text('*', { noteRef: note })
          else fill(c, inline, { ...marks, href })
          break
        }
        case 'image':
          picture(c, inline)
          break
        default:
          fill(c, inline, marks)
      }
    }
  }
  const picture = (el: Element, inline: Inline): void => {
    const href = (attr(el, 'href') ?? el.getAttribute('l:href') ?? el.getAttribute('xlink:href') ?? '').replace(/^#/, '')
    if (images.has(href)) inline.image(href, attr(el, 'alt') ?? '')
  }
  const para = (el: Element, align: Align = null, marks: Marks = {}): Block[] => {
    const inline = new Inline()
    fill(el, inline, marks)
    return inline.blocks((c) => paragraph(c, align), align)
  }

  const titleOf = (el: Element | null): string =>
    joinTitle(children(el, 'p').map((p) => para(p).map(blockText).join(' ')))

  const verse = (el: Element): Block[] => {
    const inline = new Inline()
    children(el, 'v').forEach((v, i) => {
      if (i > 0) inline.br()
      fill(v, inline, {})
    })
    return inline.blocks((c) => paragraph(c))
  }

  const readBlocks = (els: Element[], depth: number): Block[] => {
    const out: Block[] = []
    let sections = 0
    for (const el of els) {
      switch (nameOf(el)) {
        case 'p':
          out.push(...para(el))
          break
        case 'subtitle': {
          const made = para(el)
          // "* * *" is a scene break (split.ts turns it into one), the rest are subheadings.
          const text = made.map(blockText).join('')
          out.push(...(/[\p{L}\p{N}]/u.test(text) ? made.map((b) => (b.type === 'paragraph' ? heading(SUBHEADING, b.content ?? []) : b)) : made))
          break
        }
        case 'empty-line':
          out.push({ type: 'paragraph' })
          break
        case 'image': {
          const inline = new Inline()
          picture(el, inline)
          out.push(...inline.blocks((c) => paragraph(c)))
          break
        }
        case 'epigraph':
        case 'cite':
        case 'annotation':
          out.push(...quote(readBlocks(kids(el), depth).filter((b) => b.content)))
          break
        case 'text-author':
          out.push(...para(el, 'right', { italic: true }))
          break
        case 'date':
          out.push(...para(el, 'right'))
          break
        case 'poem': {
          const title = titleOf(child(el, 'title'))
          if (title) out.push(paragraph([{ type: 'text', text: title, marks: [{ type: 'bold' }] }]))
          out.push(...readBlocks(kids(el).filter((c) => nameOf(c) !== 'title'), depth))
          break
        }
        case 'stanza':
          out.push(...verse(el))
          break
        case 'table':
          for (const r of [...all(el, 'tr'), ...all(el, 'x-tr')]) {
            out.push(...tableRow(kids(r).map((c) => para(c))))
          }
          break
        case 'section': {
          const title = titleOf(child(el, 'title'))
          if (title) out.push({ type: 'heading', attrs: { level: depth }, content: [{ type: 'text', text: title }] })
          // Sections without a title are parts of a text set apart.
          else if (sections > 0) out.push({ type: 'horizontalRule' })
          sections++
          out.push(...readBlocks(kids(el).filter((c) => nameOf(c) !== 'title'), depth + 1))
          break
        }
      }
    }
    return out
  }

  for (const b of bodies.filter(isNotes)) {
    for (const s of all(b, 'section')) {
      const id = attr(s, 'id')
      if (id) notes.set(id, readBlocks(kids(s).filter((c) => nameOf(c) !== 'title'), 9).filter((x) => x.content))
    }
  }

  const info = child(child(root, 'description'), 'title-info')
  const text = bodies.filter((b) => !isNotes(b))
  const blocks: Block[] = []
  for (const [i, b] of text.entries()) {
    const title = titleOf(child(b, 'title'))
    // Further bodies are parts with a title of their own.
    if (i > 0 && title) blocks.push({ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: title }] })
    blocks.push(...readBlocks(kids(b).filter((c) => nameOf(c) !== 'title'), i > 0 && title ? 2 : 1))
  }
  if (blocks.length === 0) throw new ImportError('empty')
  return { name, title: child(info, 'book-title')?.textContent?.trim() || titleOf(child(text[0], 'title')), blocks, images, notes }
}
