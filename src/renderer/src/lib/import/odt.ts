import {
  type Align,
  type Block,
  ImportError,
  Inline,
  type Marks,
  type ParsedFile,
  heading,
  list,
  listItem,
  paragraph,
  tableRow
} from './model'
import { decodeXml } from './encoding'
import { all, attr, kid, kids, mustXml, parseXml, pictureBlob } from './xml'
import { Archive } from './zip'

interface Style {
  parent: string | null
  marks: Marks
  align: Align | undefined
  indent: boolean | undefined
  outline: number | null
}

const cm = (v: string | null): number | null => {
  const m = /^(-?[\d.]+)(cm|mm|in|pt)$/.exec(v ?? '')
  if (!m) return null
  return Number(m[1]) * { cm: 1, mm: 0.1, in: 2.54, pt: 0.0353 }[m[2] as 'cm']
}

export async function parseOdt(name: string, bytes: Uint8Array): Promise<ParsedFile> {
  const zip = await Archive.open(bytes)
  const read = async (path: string): Promise<Document | null> => {
    const data = await zip.read(path)
    return data ? parseXml(decodeXml(data)) : null
  }
  const raw = await zip.read('content.xml')
  if (!raw) throw new ImportError('damaged')
  if (/<(?:\w+:)?encryption-data/.test(new TextDecoder().decode((await zip.read('META-INF/manifest.xml')) ?? new Uint8Array()))) {
    throw new ImportError('protected')
  }
  const content = mustXml(decodeXml(raw))
  const stylesXml = await read('styles.xml')

  const styles = new Map<string, Style>()
  const orderedLists = new Map<string, boolean[]>()
  for (const doc of [stylesXml, content]) {
    if (!doc) continue
    for (const s of all(doc, 'style')) {
      const t = kid(s, 'text-properties')
      const p = kid(s, 'paragraph-properties')
      const marks: Marks = {}
      const weight = attr(t, 'font-weight')
      if (weight) marks.bold = weight === 'bold' || Number(weight) >= 600
      const slant = attr(t, 'font-style')
      if (slant) marks.italic = slant !== 'normal'
      const under = attr(t, 'text-underline-style')
      if (under) marks.underline = under !== 'none'
      const strike = attr(t, 'text-line-through-style')
      if (strike) marks.strike = strike !== 'none'
      const pos = attr(t, 'text-position')
      if (pos) {
        marks.superscript = /^(super|[1-9])/.test(pos)
        marks.subscript = /^(sub|-)/.test(pos)
      }
      const align = attr(p, 'text-align')
      const indent = cm(attr(p, 'text-indent'))
      const outline = attr(s, 'default-outline-level')
      styles.set(`${attr(s, 'family')}:${attr(s, 'name')}`, {
        parent: attr(s, 'parent-style-name'),
        marks,
        align: align === null ? undefined : align === 'center' ? 'center' : align === 'end' || align === 'right' ? 'right' : null,
        indent: indent === null ? undefined : indent > 0.2,
        outline: outline ? Number(outline) : null
      })
    }
    for (const l of all(doc, 'list-style')) {
      const levels: boolean[] = []
      for (const lvl of kids(l)) levels[(Number(attr(lvl, 'level')) || 1) - 1] = lvl.localName === 'list-level-style-number'
      orderedLists.set(attr(l, 'name') ?? '', levels)
    }
  }
  const styleOf = (family: string, id: string | null): { marks: Marks; align: Align; indent: boolean; names: string[] } => {
    const names: string[] = []
    const line: Style[] = []
    for (let at = id; at && !names.includes(at); ) {
      names.push(at)
      const s: Style | undefined = styles.get(`${family}:${at}`)
      if (!s) break
      line.unshift(s)
      at = s.parent
    }
    const out = { marks: {} as Marks, align: null as Align, indent: false, names }
    for (const s of line) {
      Object.assign(out.marks, s.marks)
      if (s.align !== undefined) out.align = s.align
      if (s.indent !== undefined) out.indent = s.indent
    }
    return out
  }

  const images = new Map<string, Blob>()
  const wanted = new Set<string>()
  const notes = new Map<string, Block[]>()
  let title = ''
  let column = 17
  if (stylesXml) {
    const page = kid(all(stylesXml, 'page-layout')[0], 'page-layout-properties')
    const width = cm(attr(page, 'page-width'))
    if (width) column = Math.max(4, width - (cm(attr(page, 'margin-left')) ?? 2) - (cm(attr(page, 'margin-right')) ?? 2))
  }

  const readPara = (p: Element, level: number): Block[] => {
    const style = styleOf('paragraph', attr(p, 'style-name'))
    const inline = new Inline()
    const boxes: Block[] = []
    const base: Marks = level > 0 ? {} : style.marks
    const walk = (el: Element, marks: Marks): void => {
      for (const n of Array.from(el.childNodes)) {
        if (n.nodeType === Node.TEXT_NODE || n.nodeType === Node.CDATA_SECTION_NODE) {
          inline.text((n.nodeValue ?? '').replace(/\s+/g, ' '), marks)
          continue
        }
        if (n.nodeType !== Node.ELEMENT_NODE) continue
        const c = n as Element
        switch (c.localName) {
          case 'span': {
            const own = styleOf('text', attr(c, 'style-name')).marks
            walk(c, level > 0 ? marks : { ...marks, ...own })
            break
          }
          case 'a':
            walk(c, { ...marks, href: attr(c, 'href') ?? undefined })
            break
          case 's':
            inline.text(' ', marks)
            break
          case 'tab':
            inline.text('\t', marks)
            break
          case 'line-break':
            inline.br()
            break
          case 'note': {
            const id = attr(c, 'id') ?? `n${notes.size}`
            const body = kid(c, 'note-body')
            notes.set(id, body ? readBlocks(kids(body)).filter((b) => b.content) : [])
            inline.text('*', { noteRef: id })
            break
          }
          case 'frame': {
            const width = cm(attr(c, 'width'))
            const image = kid(c, 'image')
            const href = attr(image, 'href')
            if (href) {
              wanted.add(href.replace(/^\.\//, ''))
              const pct = width ? Math.round((width / column) * 100) : null
              inline.image(
                href.replace(/^\.\//, ''),
                kid(c, 'desc')?.textContent ?? '',
                pct === null || pct >= 97 || pct < 1 ? null : pct
              )
            }
            const box = kid(c, 'text-box')
            if (box) boxes.push(...readBlocks(kids(box)))
            break
          }
          case 'annotation':
          case 'annotation-end':
          case 'bookmark':
          case 'bookmark-start':
          case 'bookmark-end':
            break
          default:
            walk(c, marks)
        }
      }
    }
    walk(p, base)
    const blocks = inline.blocks(
      (c, tabbed) => (level > 0 ? heading(level, c) : paragraph(c, style.align, style.indent || tabbed)),
      style.align
    )
    if (blocks.length === 0 && boxes.length === 0 && level === 0) return [{ type: 'paragraph' }]
    return [...blocks, ...boxes]
  }

  const readList = (el: Element, styleName: string | null, depth: number): Block[] => {
    const own = attr(el, 'style-name') ?? styleName
    const items = kids(el)
      .filter((i) => i.localName === 'list-item' || i.localName === 'list-header')
      .map((i) =>
        kids(i).flatMap((c) => (c.localName === 'list' ? readList(c, own, depth + 1) : readBlocks([c]))).filter((b) => b.content || b.type === 'image')
      )
    // Chapter headings numbered automatically are headings in a list.
    if (items.some((i) => i.some((b) => b.type === 'heading'))) return items.flat()
    const made = list(orderedLists.get(own ?? '')?.[depth] ?? false, items.map(listItem))
    return made ? [made] : []
  }

  const readBlocks = (els: Element[]): Block[] =>
    els.flatMap((el): Block[] => {
      switch (el.localName) {
        case 'h':
          return readPara(el, Number(attr(el, 'outline-level')) || 1)
        case 'p': {
          const { names } = styleOf('paragraph', attr(el, 'style-name'))
          if (names.includes('Title') && !title) {
            title = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
            return []
          }
          return readPara(el, 0)
        }
        case 'list':
          return readList(el, null, 0)
        case 'section':
          return readBlocks(kids(el))
        case 'table':
          return all(el, 'table-row').flatMap((r) =>
            tableRow(kids(r, 'table-cell').map((c) => readBlocks(kids(c)).filter((b) => b.content || b.type === 'image')))
          )
        // Generated indexes, tracked deletions, forms.
        default:
          return []
      }
    })

  const text = all(content, 'text').find((e) => e.parentElement?.localName === 'body')
  if (!text) throw new ImportError('damaged')
  const blocks = readBlocks(kids(text))

  for (const path of wanted) {
    const data = await zip.read(path)
    const blob = data && pictureBlob(data, path)
    if (blob) images.set(path, blob)
  }
  if (!title) {
    const meta = await read('meta.xml')
    title = (meta && all(meta, 'title')[0]?.textContent?.trim()) || ''
  }
  return { name, title, blocks, images, notes }
}
