import {
  type Align,
  type Block,
  ImportError,
  Inline,
  type ListLine,
  type Marks,
  type ParsedFile,
  heading,
  nestList,
  paragraph,
  tableRow
} from './model'
import { highlightByName } from './colors'
import { decodeXml } from './encoding'
import { all, attr, kid, kids, mustXml, parseXml, pictureBlob } from './xml'
import { Archive, resolvePath } from './zip'

/** Bold, italic and the like as a style or a run sets them; undefined: not set. */
type RunProps = Pick<Marks, 'bold' | 'italic' | 'underline' | 'strike' | 'superscript' | 'subscript' | 'highlight'> & {
  hidden?: boolean
}

interface Style {
  name: string
  basedOn: string | null
  run: RunProps
  outline: number | null
  align: string | null
  firstLine: number | null
  num: { id: string; level: number } | null
}

interface Para {
  role: 'text' | 'title' | 'toc' | 'heading'
  level: number
  run: RunProps
  align: Align
  indent: boolean
  num: { id: string; level: number } | null
}

const isOn = (el: Element | null): boolean | undefined => {
  if (!el) return undefined
  const v = attr(el, 'val')
  return !(v === '0' || v === 'false' || v === 'off' || v === 'none')
}

function runProps(rPr: Element | null): RunProps {
  if (!rPr) return {}
  const out: RunProps = {}
  const set = (key: keyof RunProps, value: boolean | undefined): void => {
    if (value !== undefined) (out as Record<string, unknown>)[key] = value
  }
  set('bold', isOn(kid(rPr, 'b')))
  set('italic', isOn(kid(rPr, 'i')))
  set('underline', isOn(kid(rPr, 'u')))
  set('strike', isOn(kid(rPr, 'strike')) ?? isOn(kid(rPr, 'dstrike')))
  set('hidden', isOn(kid(rPr, 'vanish')))
  const vert = attr(kid(rPr, 'vertAlign'), 'val')
  if (vert) {
    out.superscript = vert === 'superscript'
    out.subscript = vert === 'subscript'
  }
  const mark = attr(kid(rPr, 'highlight'), 'val')
  if (mark) out.highlight = highlightByName(mark)
  return out
}

function paraNum(pPr: Element | null): { id: string; level: number } | null {
  const num = kid(pPr, 'numPr')
  if (!num) return null
  return { id: attr(kid(num, 'numId'), 'val') ?? '0', level: Number(attr(kid(num, 'ilvl'), 'val')) || 0 }
}

function firstLine(pPr: Element | null): number | null {
  const ind = kid(pPr, 'ind')
  if (!ind) return null
  const v = attr(ind, 'firstLine') ?? attr(ind, 'firstLineChars')
  if (v !== null) return Number(v) || 0
  return attr(ind, 'hanging') !== null ? 0 : null
}

export async function parseDocx(name: string, bytes: Uint8Array): Promise<ParsedFile> {
  const zip = await Archive.open(bytes)
  const text = async (path: string): Promise<string | null> => {
    const data = await zip.read(path)
    return data && decodeXml(data)
  }

  // The main part is named by the package, usually word/document.xml.
  const rootRels = await text('_rels/.rels')
  const mainRel =
    rootRels &&
    all(mustXml(rootRels), 'Relationship').find((r) => /\/officeDocument$/.test(attr(r, 'Type') ?? ''))
  const main = mainRel ? resolvePath('', attr(mainRel, 'Target') ?? '') : 'word/document.xml'
  const source = await text(main)
  if (!source) throw new ImportError('damaged')
  const doc = mustXml(source)
  const body = kid(doc.documentElement, 'body')
  if (!body) throw new ImportError('damaged')

  const relsOf = async (part: string): Promise<Map<string, { target: string; type: string; external: boolean }>> => {
    const cut = part.lastIndexOf('/') + 1
    const raw = await text(`${part.slice(0, cut)}_rels/${part.slice(cut)}.rels`)
    const out = new Map<string, { target: string; type: string; external: boolean }>()
    const xml = raw && parseXml(raw)
    for (const r of xml ? all(xml, 'Relationship') : []) {
      const external = attr(r, 'TargetMode') === 'External'
      const target = attr(r, 'Target') ?? ''
      out.set(attr(r, 'Id') ?? '', {
        target: external ? target : resolvePath(part, target),
        type: (attr(r, 'Type') ?? '').split('/').pop() ?? '',
        external
      })
    }
    return out
  }
  const rels = await relsOf(main)
  const partOf = (type: string): string | null => [...rels.values()].find((r) => r.type === type)?.target ?? null
  const xmlOf = async (type: string): Promise<Document | null> => {
    const path = partOf(type)
    const raw = path && (await text(path))
    return raw ? parseXml(raw) : null
  }

  // --- Styles ---
  const styles = new Map<string, Style>()
  let defaultStyle: string | null = null
  const stylesXml = await xmlOf('styles')
  for (const s of stylesXml ? all(stylesXml, 'style') : []) {
    const id = attr(s, 'styleId') ?? ''
    const pPr = kid(s, 'pPr')
    const outline = attr(kid(pPr, 'outlineLvl'), 'val')
    styles.set(id, {
      name: (attr(kid(s, 'name'), 'val') ?? '').toLowerCase(),
      basedOn: attr(kid(s, 'basedOn'), 'val'),
      run: runProps(kid(s, 'rPr')),
      outline: outline === null ? null : Number(outline),
      align: attr(kid(pPr, 'jc'), 'val'),
      firstLine: firstLine(pPr),
      num: paraNum(pPr)
    })
    if (attr(s, 'type') === 'paragraph' && /^(1|true)$/.test(attr(s, 'default') ?? '')) defaultStyle = id
  }
  /** A style and what it is based on, the most basic first. */
  const chain = (id: string | null): Style[] => {
    const out: Style[] = []
    const seen = new Set<string>()
    for (let at = id; at && !seen.has(at); at = styles.get(at)?.basedOn ?? null) {
      seen.add(at)
      const s = styles.get(at)
      if (s) out.unshift(s)
    }
    return out
  }
  const docRun = stylesXml ? runProps(kid(kid(all(stylesXml, 'docDefaults')[0], 'rPrDefault'), 'rPr')) : {}

  // --- Numbering: which lists are numbered, which have bullets ---
  const numbered = new Map<string, Map<number, string>>()
  const numXml = await xmlOf('numbering')
  if (numXml) {
    const abstracts = new Map<string, Map<number, string>>()
    const levels = (el: Element): Map<number, string> =>
      new Map(kids(el, 'lvl').map((l) => [Number(attr(l, 'ilvl')) || 0, attr(kid(l, 'numFmt'), 'val') ?? 'decimal']))
    for (const a of all(numXml, 'abstractNum')) abstracts.set(attr(a, 'abstractNumId') ?? '', levels(a))
    for (const n of kids(numXml.documentElement, 'num')) {
      numbered.set(attr(n, 'numId') ?? '', abstracts.get(attr(kid(n, 'abstractNumId'), 'val') ?? '') ?? new Map())
    }
  }

  const styleCache = new Map<string | null, Para>()
  const styleOf = (id: string | null): Para => {
    const hit = styleCache.get(id)
    if (hit) return hit
    const line = chain(id)
    const own = line[line.length - 1]
    const made: Para = { role: 'text', level: 0, run: { ...docRun }, align: null, indent: false, num: null }
    for (const s of line) {
      Object.assign(made.run, s.run)
      if (s.align !== null) made.align = s.align === 'center' ? 'center' : s.align === 'right' || s.align === 'end' ? 'right' : null
      if (s.firstLine !== null) made.indent = s.firstLine > 0
      if (s.num) made.num = s.num
      const named = /^heading (\d)$/.exec(s.name)
      if (named) Object.assign(made, { role: 'heading', level: Number(named[1]) })
      else if (s.outline !== null) {
        Object.assign(made, s.outline < 9 ? { role: 'heading', level: s.outline + 1 } : { role: 'text', level: 0 })
      }
    }
    if (own?.name === 'title') made.role = 'title'
    if (own && /^toc( \d| heading|$)/.test(own.name)) made.role = 'toc'
    styleCache.set(id, made)
    return made
  }

  // --- Body ---
  const images = new Map<string, Blob>()
  const wanted = new Map<string, string>()
  const notes = new Map<string, Block[]>()
  let title = ''

  // Width of the text column: a picture's size is kept as a share of it.
  const sect = all(body, 'sectPr').pop()
  const page = Number(attr(kid(sect, 'pgSz'), 'w')) || 11906
  const mar = kid(sect, 'pgMar')
  const column = Math.max(2000, page - (Number(attr(mar, 'left')) || 1701) - (Number(attr(mar, 'right')) || 850)) * 635

  const readPart = (root: Element, partRels: typeof rels, notePrefix: string): Block[] => {
    /** Fields nest; text before the separator is an instruction. */
    const readPara = (p: Element, fields: Array<{ code: string; shown: boolean }>): { blocks: Block[]; para: Para } => {
      const pPr = kid(p, 'pPr')
      const styleId = attr(kid(pPr, 'pStyle'), 'val') ?? defaultStyle
      const para = { ...styleOf(styleId) }
      const jc = attr(kid(pPr, 'jc'), 'val')
      if (jc !== null) para.align = jc === 'center' ? 'center' : jc === 'right' || jc === 'end' ? 'right' : null
      const first = firstLine(pPr)
      if (first !== null) para.indent = first > 0
      para.num = paraNum(pPr) ?? para.num
      const outline = attr(kid(pPr, 'outlineLvl'), 'val')
      if (outline !== null && para.role === 'text' && Number(outline) < 9) {
        para.role = 'heading'
        para.level = Number(outline) + 1
      }

      const inline = new Inline()
      const boxes: Block[] = []
      const isTitle = para.role === 'heading' || para.role === 'title'

      const picture = (relId: string | null, width: number | null, alt: string): void => {
        const rel = relId ? partRels.get(relId) : undefined
        if (!rel || rel.external) return
        wanted.set(rel.target, rel.target)
        const pct = width === null ? null : Math.round((width / column) * 100)
        inline.image(rel.target, alt, pct === null || pct >= 97 || pct < 1 ? null : pct)
      }

      const drawing = (el: Element): void => {
        const extent = all(el, 'extent')[0]
        const cx = Number(attr(extent, 'cx')) || null
        const alt = attr(all(el, 'docPr')[0], 'descr') ?? ''
        for (const blip of all(el, 'blip')) picture(attr(blip, 'embed'), cx, alt)
        for (const box of all(el, 'txbxContent')) boxes.push(...readBlocks(kids(box)))
      }

      const run = (r: Element, href: string | undefined): void => {
        const rPr = kid(r, 'rPr')
        const charStyle = chain(attr(kid(rPr, 'rStyle'), 'val'))
        const props: RunProps = Object.assign({}, para.run, ...charStyle.map((s) => s.run), runProps(rPr))
        if (props.hidden) return
        // A heading is bold because it is one; links are underlined by themselves.
        const marks: Marks = isTitle ? { italic: false } : { ...props }
        const field = fields.map((f) => /^\s*HYPERLINK\s+"([^"]+)"/i.exec(f.code)?.[1]).find(Boolean)
        const link = href || field
        if (link || href !== undefined) Object.assign(marks, { href: link, underline: false })
        const hiddenByField = (): boolean => fields.some((f) => !f.shown)
        for (const c of kids(r)) {
          switch (c.localName) {
            case 'fldChar': {
              const type = attr(c, 'fldCharType')
              if (type === 'begin') fields.push({ code: '', shown: false })
              else if (type === 'separate' && fields.length > 0) fields[fields.length - 1].shown = true
              else if (type === 'end') fields.pop()
              break
            }
            case 'instrText':
              if (fields.length > 0) fields[fields.length - 1].code += c.textContent ?? ''
              break
            case 't':
              if (!hiddenByField()) inline.text((c.textContent ?? '').replace(/[\r\n]+/g, ' '), marks)
              break
            case 'tab':
              if (!hiddenByField()) inline.text('\t', marks)
              break
            case 'noBreakHyphen':
              inline.text('\u2011', marks)
              break
            case 'sym': {
              const code = parseInt(attr(c, 'char') ?? '', 16)
              if (code >= 0xf000) inline.text('*', marks)
              else if (code) inline.text(String.fromCharCode(code), marks)
              break
            }
            case 'br':
            case 'cr':
              // A page break is not a line of its own.
              if (!/^(page|column)$/.test(attr(c, 'type') ?? '')) inline.br()
              break
            case 'footnoteReference':
            case 'endnoteReference': {
              const id = `${c.localName === 'footnoteReference' ? 'f' : 'e'}${attr(c, 'id')}`
              if (!notePrefix) inline.text('*', { noteRef: id })
              break
            }
            case 'drawing':
              drawing(c)
              break
            case 'pict':
            case 'object':
              for (const img of all(c, 'imagedata')) picture(attr(img, 'id'), null, '')
              for (const box of all(c, 'txbxContent')) boxes.push(...readBlocks(kids(box)))
              break
            case 'AlternateContent': {
              // The same thing twice, for new and old programs: the new one is read.
              const choice = kid(c, 'Choice') ?? kid(c, 'Fallback')
              for (const d of kids(choice)) {
                if (d.localName === 'drawing') drawing(d)
                else if (d.localName === 'pict') for (const img of all(d, 'imagedata')) picture(attr(img, 'id'), null, '')
              }
              break
            }
          }
        }
      }

      const walk = (el: Element, href?: string): void => {
        for (const c of kids(el)) {
          switch (c.localName) {
            case 'r':
              run(c, href)
              break
            case 'hyperlink':
              walk(c, partRels.get(attr(c, 'id') ?? '')?.target ?? '')
              break
            // Text deleted or moved away with changes tracked is gone.
            case 'del':
            case 'moveFrom':
            case 'pPr':
              break
            case 'sdt':
              walk(kid(c, 'sdtContent') ?? c, href)
              break
            case 'fldSimple':
            case 'ins':
            case 'moveTo':
            case 'smartTag':
            case 'customXml':
            case 'dir':
            case 'bdo':
              walk(c, href)
              break
          }
        }
      }
      walk(p)

      const blocks = inline.blocks(
        (content, tabbed) =>
          para.role === 'heading'
            ? heading(para.level, content)
            : paragraph(content, para.align, para.indent || tabbed),
        para.align
      )
      if (blocks.length === 0 && boxes.length === 0 && para.role === 'text') blocks.push({ type: 'paragraph' })
      return { blocks: [...blocks, ...boxes], para }
    }

    const readBlocks = (els: Element[]): Block[] => {
      const out: Block[] = []
      let lines: ListLine[] = []
      const flush = (): void => {
        out.push(...nestList(lines))
        lines = []
      }
      const fields: Array<{ code: string; shown: boolean }> = []
      for (const el of els) {
        if (el.localName === 'p') {
          const { blocks, para } = readPara(el, fields)
          if (para.role === 'toc') continue
          if (para.role === 'title' && !title && !notePrefix) {
            title = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
            continue
          }
          const format = para.num && para.num.id !== '0' ? numbered.get(para.num.id)?.get(para.num.level) : undefined
          if (format && format !== 'none' && para.role === 'text' && blocks.some((b) => b.content)) {
            lines.push({ level: para.num?.level ?? 0, ordered: format !== 'bullet', blocks })
            continue
          }
          flush()
          out.push(...blocks)
        } else if (el.localName === 'tbl') {
          flush()
          for (const row of kids(el, 'tr')) {
            out.push(...tableRow(kids(row, 'tc').map((c) => readBlocks(kids(c)).filter((b) => b.content || b.type === 'image'))))
          }
        } else if (el.localName === 'sdt') {
          // A generated table of contents is a block of its own kind.
          if (/table of contents/i.test(attr(all(el, 'docPartGallery')[0], 'val') ?? '')) continue
          flush()
          out.push(...readBlocks(kids(kid(el, 'sdtContent'))))
        } else if (el.localName === 'customXml' || el.localName === 'ins' || el.localName === 'moveTo') {
          flush()
          out.push(...readBlocks(kids(el)))
        }
      }
      flush()
      return out
    }
    return readBlocks(kids(root))
  }

  const blocks = readPart(body, rels, '')
  for (const [type, prefix, item] of [
    ['footnotes', 'f', 'footnote'],
    ['endnotes', 'e', 'endnote']
  ] as const) {
    const xml = await xmlOf(type)
    const path = partOf(type)
    if (!xml || !path) continue
    const noteRels = await relsOf(path)
    for (const n of kids(xml.documentElement, item)) {
      if (attr(n, 'type')) continue // separators
      notes.set(`${prefix}${attr(n, 'id')}`, readPart(n, noteRels, prefix).filter((b) => b.content))
    }
  }

  for (const path of wanted.keys()) {
    const data = await zip.read(path)
    const blob = data && pictureBlob(data, path)
    if (blob) images.set(path, blob)
  }
  if (!title) {
    const core = await text('docProps/core.xml')
    const xml = core && parseXml(core)
    title = (xml && all(xml, 'title')[0]?.textContent?.trim()) || ''
  }
  return { name, title, blocks, images, notes }
}
