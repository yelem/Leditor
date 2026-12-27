import {
  type Align,
  type Block,
  Inline,
  type Marks,
  type ParsedFile,
  heading,
  list,
  listItem,
  paragraph,
  quote,
  tableRow,
  titleHeading
} from './model'
import { decodeHtml } from './encoding'
import { attr, base64Bytes, kids, pictureBlob } from './xml'

const SKIP = new Set([
  'script', 'style', 'head', 'title', 'meta', 'link', 'template', 'noscript', 'iframe', 'object', 'video', 'audio',
  'form', 'button', 'input', 'select', 'textarea', 'nav', 'math', 'canvas', 'rt', 'rp'
])
const INLINE = new Set([
  'a', 'abbr', 'acronym', 'b', 'bdi', 'bdo', 'big', 'cite', 'code', 'del', 'dfn', 'em', 'font', 'i', 'ins', 'kbd',
  'label', 'mark', 'q', 'ruby', 'rb', 's', 'samp', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'time', 'tt',
  'u', 'var', 'br', 'img', 'svg', 'image', 'wbr', 'p:p', 'o:p'
])

export interface HtmlOptions {
  /** Style sheets of the page: books mark italics with classes. */
  css?: string[]
  /** Key of a stored picture for an `src`, null to leave it out. */
  image: (src: string) => string | null
  /** Headings to put in at elements with these ids ('' is the start of the page). */
  anchors?: Map<string, { level: number; title: string }>
  /** Added to the levels of the page's own headings. */
  levelShift?: number
  notes?: Map<string, Block[]>
  /** Makes note ids unique among the pages of a book. */
  notePrefix?: string
}

type Look = Marks & { align?: Align; indent?: boolean; hidden?: boolean }

function lookOf(style: CSSStyleDeclaration): Look {
  const out: Look = {}
  const weight = style.fontWeight
  if (weight) out.bold = weight === 'bold' || weight === 'bolder' || Number(weight) >= 600
  if (style.fontStyle) out.italic = /italic|oblique/.test(style.fontStyle)
  const line = `${style.textDecoration} ${style.textDecorationLine}`
  if (/underline/.test(line)) out.underline = true
  if (/line-through/.test(line)) out.strike = true
  if (style.verticalAlign) {
    out.superscript = /super/.test(style.verticalAlign)
    out.subscript = /sub/.test(style.verticalAlign)
  }
  if (style.textAlign) out.align = style.textAlign === 'center' ? 'center' : /right|end/.test(style.textAlign) ? 'right' : null
  if (style.textIndent) out.indent = parseFloat(style.textIndent) > 0
  if (style.display === 'none') out.hidden = true
  return out
}

/** What the page's style sheets say about its elements, as far as it matters here. */
function sheetLooks(root: Element, css: string[]): Map<Element, Look> {
  const looks = new Map<Element, Look>()
  for (const text of css) {
    const sheet = new CSSStyleSheet()
    try {
      sheet.replaceSync(text)
    } catch {
      continue
    }
    for (const rule of Array.from(sheet.cssRules)) {
      if (!(rule instanceof CSSStyleRule)) continue
      const look = lookOf(rule.style)
      if (Object.keys(look).length === 0) continue
      let hits: Element[] = []
      try {
        hits = Array.from(root.querySelectorAll(rule.selectorText))
      } catch {
        continue
      }
      for (const el of hits) looks.set(el, { ...looks.get(el), ...look })
    }
  }
  return looks
}

const TAG_MARKS: Record<string, Marks> = {
  b: { bold: true },
  strong: { bold: true },
  i: { italic: true },
  em: { italic: true },
  cite: { italic: true },
  dfn: { italic: true },
  var: { italic: true },
  u: { underline: true },
  ins: { underline: true },
  s: { strike: true },
  strike: { strike: true },
  sub: { subscript: true },
  sup: { superscript: true },
  code: { code: true },
  tt: { code: true },
  kbd: { code: true },
  samp: { code: true },
  mark: { highlight: true }
}

/** Word saves a list as paragraphs that start with the marker: the last block becomes an item. */
function asListItem(out: Block[]): void {
  const last = out[out.length - 1]
  const first = last?.type === 'paragraph' ? last.content?.[0] : undefined
  const m = /^(?:([\u00b7o\u00a7])|(?:\d{1,3}|\p{L})[.)])[\s\u00a0]{2,}/u.exec(first?.text ?? '')
  if (!last?.content || !first || !m) return
  first.text = first.text!.slice(m[0].length)
  const item = listItem([paragraph(first.text ? last.content : last.content.slice(1))])
  const type = m[1] ? 'bulletList' : 'orderedList'
  const before = out[out.length - 2]
  if (!item) return
  out.pop()
  if (before?.type === type && before.content) before.content.push(item)
  else out.push(...[list(!m[1], [item])].filter((b): b is Block => b !== null))
}

interface Ctx {
  marks: Marks
  align: Align
  indent: boolean
  pre: boolean
}

export function htmlBlocks(root: Element, options: HtmlOptions): Block[] {
  const looks = sheetLooks(root.ownerDocument.documentElement, options.css ?? [])
  const { anchors, notes, notePrefix = '', levelShift = 0 } = options

  const epubType = (el: Element): string => el.getAttribute('epub:type') ?? attr(el, 'type') ?? ''
  const noteEls = new Map<string, Element>()
  if (notes) {
    for (const el of Array.from(root.querySelectorAll('aside[id], li[id], div[id], section[id]'))) {
      if (/\b(footnote|endnote|rearnote)\b/.test(epubType(el)) || /^(ftn|edn)\d+$/.test(el.id)) noteEls.set(el.id, el)
    }
  }
  const noteSet = new Set(noteEls.values())

  /** One run of blocks: the page, a list item, a quote, a table cell. */
  const read = (nodes: Node[], start: Ctx, inNote = false): Block[] => {
    const out: Block[] = []
    let inline = new Inline()
    let make: { level: number; align: Align; indent: boolean } = { level: 0, align: start.align, indent: start.indent }

    const flush = (): void => {
      const { level, align, indent } = make
      out.push(...inline.blocks((c, tabbed) => (level > 0 ? heading(level, c) : paragraph(c, align, indent || tabbed)), align))
      inline = new Inline()
    }
    const anchor = (id: string): void => {
      const hit = anchors?.get(id)
      if (!hit) return
      anchors?.delete(id)
      // Inside a paragraph (an <a id> in the heading) the title goes before it.
      out.push({ ...titleHeading(hit.level, hit.title), attrs: { level: hit.level, toc: true } })
    }

    const walk = (node: Node, ctx: Ctx): void => {
      if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
        const text = node.nodeValue ?? ''
        if (inline.isEmpty && !text.trim() && !text.includes('\u00a0')) return
        if (inline.isEmpty && make.level === 0) make = { level: 0, align: ctx.align, indent: ctx.indent }
        // Line ends in the source are spaces; an indent is a no-break space or a style.
        inline.text(/^[\s]+$/.test(text) && !text.includes('\u00a0') ? ' ' : text.replace(/[ \t\r\n\f]+/g, ' '), ctx.marks)
        return
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return
      const el = node as Element
      const tag = el.localName.toLowerCase()
      if (SKIP.has(tag) || (noteSet.has(el) && !inNote)) return
      const sheet = looks.get(el) ?? {}
      const style = (el as HTMLElement).style as CSSStyleDeclaration | undefined
      const look: Look = { ...sheet, ...(style && el.hasAttribute('style') ? lookOf(style) : {}) }
      if (look.hidden) return
      if (el.id) anchor(el.id)
      const { align, indent, hidden: _hidden, ...lookMarks } = look

      // Changes tracked by Word: what was deleted is gone, what was added is text.
      const tracked = el.hasAttribute('datetime')
      if (tag === 'del' && tracked) return

      if (tag === 'br') {
        inline.br()
        return
      }
      if (tag === 'img' || tag === 'image') {
        const src = attr(el, 'src') ?? attr(el, 'href') ?? el.getAttribute('xlink:href')
        const key = src ? options.image(src) : null
        if (key) inline.image(key, el.getAttribute('alt') ?? '')
        return
      }
      const next: Ctx = {
        ...ctx,
        marks: { ...ctx.marks, ...(tracked ? {} : tag === 'del' ? TAG_MARKS.s : TAG_MARKS[tag]), ...lookMarks },
        align: align !== undefined ? align : el.getAttribute('align') === 'center' || tag === 'center' ? 'center' : ctx.align,
        indent: indent !== undefined ? indent : ctx.indent
      }
      if (INLINE.has(tag) || tag === 'font') {
        if (tag === 'a') {
          const href = el.getAttribute('href') ?? ''
          // Word: a link to #_ftn1, the note is #ftn1.
          const id = href.startsWith('#') ? href.slice(1).replace(/^_(?=(?:ftn|edn)\d)/, '') : ''
          const target = noteEls.get(id)
          next.marks = { ...next.marks, underline: false }
          if (target && notes && !inNote) {
            const key = `${notePrefix}${id}`
            if (!notes.has(key)) notes.set(key, read(Array.from(target.childNodes), plain, true).filter((b) => b.content))
            inline.text('*', { noteRef: key })
            return
          }
          if (/\bbacklink\b/.test(epubType(el)) || /^#_(?:ftn|edn)ref\d/.test(href)) return
          if (href) next.marks = { ...next.marks, href }
        }
        for (const c of Array.from(el.childNodes)) walk(c, next)
        return
      }

      // --- Blocks ---
      flush()
      const inside = (): void => {
        for (const c of Array.from(el.childNodes)) walk(c, next)
        flush()
      }
      const nested = (): Block[] => read(Array.from(el.childNodes), { ...next, align: null }, inNote)
      const h = /^h([1-6])$/.exec(tag)
      if (h) {
        make = { level: Number(h[1]) + levelShift, align: next.align, indent: false }
        next.marks = {}
        // Marks from the style sheet inside a heading are its design.
        const text = new Inline()
        const fill = (n: Node): void => {
          if (n.nodeType === Node.TEXT_NODE) text.text((n.nodeValue ?? '').replace(/\s+/g, ' '))
          else if (n.nodeType === Node.ELEMENT_NODE) {
            const e = n as Element
            const name = e.localName.toLowerCase()
            if (e.id) anchor(e.id)
            if (name === 'br') text.br()
            else if (name === 'img' || name === 'image') {
              const key = options.image(attr(e, 'src') ?? attr(e, 'href') ?? '')
              if (key) text.image(key, e.getAttribute('alt') ?? '')
            } else if (!SKIP.has(name)) {
              if (!INLINE.has(name)) text.br()
              for (const c of Array.from(e.childNodes)) fill(c)
            }
          }
        }
        for (const c of Array.from(el.childNodes)) fill(c)
        inline = text
        flush()
      } else if (tag === 'ul' || tag === 'ol' || tag === 'menu') {
        const items = kids(el).map((li) => {
          if (li.localName !== 'li') return listItem(read([li], plain, inNote))
          if (li.id) anchor(li.id)
          return noteSet.has(li) && !inNote ? null : listItem(read(Array.from(li.childNodes), { ...next, align: null }, inNote))
        })
        const made = list(tag === 'ol', items, Number(el.getAttribute('start')) || 1)
        if (made) out.push(made)
      } else if (tag === 'blockquote') out.push(...quote(nested()))
      else if (tag === 'hr') out.push({ type: 'horizontalRule' })
      else if (tag === 'pre') {
        const text = (el.textContent ?? '').replace(/^\n|\s+$/g, '')
        if (text) out.push({ type: 'codeBlock', content: [{ type: 'text', text }] })
      } else if (tag === 'tr') {
        out.push(...tableRow(kids(el).map((c) => read(Array.from(c.childNodes), { ...next, align: null }, inNote))))
      } else {
        make = { level: 0, align: next.align, indent: next.indent }
        inside()
        if (/\bMsoListParagraph/.test(el.className)) asListItem(out)
      }
      make = { level: 0, align: ctx.align, indent: ctx.indent }
    }

    anchor('')
    for (const n of nodes) walk(n, start)
    flush()
    return out
  }
  const plain: Ctx = { marks: {}, align: null, indent: false, pre: false }
  return read([root], plain)
}

/** A data: picture as a Blob; others would have to be fetched, which the app never does. */
export function dataPicture(src: string): Blob | null {
  const m = /^data:(image\/[\w.+-]+);base64,(.*)$/is.exec(src)
  const bytes = m && base64Bytes(m[2])
  return bytes ? pictureBlob(bytes, m[1].includes('svg') ? 'x.svg' : '') : null
}

export function parseHtml(name: string, bytes: Uint8Array): ParsedFile {
  const doc = new DOMParser().parseFromString(decodeHtml(bytes), 'text/html')
  const images = new Map<string, Blob>()
  const notes = new Map<string, Block[]>()
  const css = Array.from(doc.querySelectorAll('style')).map((s) => s.textContent ?? '')
  const blocks = htmlBlocks(doc.body, {
    css,
    image: (src) => {
      const blob = dataPicture(src)
      if (!blob) return null
      const key = `p${images.size}`
      images.set(key, blob)
      return key
    },
    notes
  })
  return { name, title: doc.title.replace(/\s+/g, ' ').trim(), blocks, images, notes }
}
