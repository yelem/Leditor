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
import { highlightByIndex } from './colors'
import { pictureBlob } from './xml'

/** Windows character sets as fonts name them. */
const CHARSET: Record<number, string> = {
  0: 'windows-1252',
  77: 'macintosh',
  128: 'shift_jis',
  129: 'euc-kr',
  134: 'gbk',
  136: 'big5',
  161: 'windows-1253',
  162: 'windows-1254',
  177: 'windows-1255',
  178: 'windows-1256',
  186: 'windows-1257',
  204: 'windows-1251',
  222: 'windows-874',
  238: 'windows-1250'
}
const CODEPAGE: Record<number, string> = { 866: 'ibm866', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 10000: 'macintosh', 10007: 'x-mac-cyrillic', 65001: 'utf-8' }
const pageName = (n: number): string => CODEPAGE[n] ?? (n >= 1250 && n <= 1258 ? `windows-${n}` : 'windows-1252')

const SYMBOL: Record<string, string> = {
  emdash: '—', endash: '–', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '\u2022',
  emspace: '\u2003', enspace: ' ', qmspace: ' ', tab: '\t'
}

/** Groups whose text is not the text of the book. */
const SKIP = new Set([
  'colortbl', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf', 'nonshppict', 'xe', 'tc',
  'rsidtbl', 'generator', 'themedata', 'colorschememapping', 'latentstyles', 'datastore', 'pnseclvl', 'annotation',
  'atnid', 'atnauthor', 'atndate', 'atnref', 'listtable', 'listoverridetable', 'filetbl', 'revtbl', 'private', 'objdata',
  'ftnsep', 'ftnsepc', 'aftnsep', 'aftnsepc', 'bkmkstart', 'bkmkend', 'sp', 'sn', 'sv', 'xmlnstbl', 'mmathPr'
])

interface State {
  dest: 'text' | 'skip' | 'fonttbl' | 'stylesheet' | 'info' | 'title' | 'pict' | 'fldinst' | 'listtext'
  marks: Marks
  hidden: boolean
  font: number
  uc: number
}

interface Para {
  style: number
  outline: number | null
  align: Align
  indent: boolean
  listed: boolean
  level: number
  table: boolean
}

/** A text being filled: the body or a footnote. */
interface Flow {
  out: Block[]
  lines: ListLine[]
  inline: Inline
  para: Para
  marker: string
  cells: Block[][]
  cell: Block[]
}

const newPara = (): Para => ({ style: 0, outline: null, align: null, indent: false, listed: false, level: 0, table: false })
const newFlow = (): Flow => ({ out: [], lines: [], inline: new Inline(), para: newPara(), marker: '', cells: [], cell: [] })

export function parseRtf(name: string, bytes: Uint8Array): ParsedFile {
  const images = new Map<string, Blob>()
  const notes = new Map<string, Block[]>()
  let title = ''
  let codepage = 'windows-1252'
  const fonts = new Map<number, string>()
  const styles = new Map<number, { name: string; outline: number | null }>()
  let fontAt = 0
  let styleAt = 0
  let styleOutline: number | null = null
  let styleName = ''

  let state: State = { dest: 'text', marks: {}, hidden: false, font: -1, uc: 1 }
  const stack: Array<{ state: State; onClose?: () => void }> = []
  let onClose: (() => void) | undefined
  let flow = newFlow()
  /** Links of the fields around the current text. */
  const links: string[] = []
  let instruction = ''
  let listText = ''
  let pict = { nibbles: [] as number[], bin: null as Uint8Array | null, wgoal: 0, scale: 100, known: false }

  // --- Text: bytes of one encoding are decoded together, multi-byte ones need it ---
  let pending: number[] = []
  let pendingPage = codepage
  let skipChars = 0
  let half = ''
  const put = (text: string): void => {
    switch (state.dest) {
      case 'text':
        if (!state.hidden) {
          const href = links[links.length - 1]
          flow.inline.text(text, href ? { ...state.marks, href, underline: false } : state.marks)
        }
        break
      case 'stylesheet':
        styleName += text
        break
      case 'title':
        title += text
        break
      case 'fldinst':
        instruction += text
        break
      case 'listtext':
        listText += text
        break
    }
  }
  const settle = (): void => {
    if (pending.length === 0) return
    const data = new Uint8Array(pending)
    pending = []
    let text = ''
    try {
      text = new TextDecoder(pendingPage).decode(data)
    } catch {
      text = new TextDecoder('windows-1252').decode(data)
    }
    put(text)
  }
  const byte = (b: number): void => {
    if (skipChars > 0) {
      skipChars--
      return
    }
    const page = fonts.get(state.font) ?? codepage
    if (page !== pendingPage) {
      settle()
      pendingPage = page
    }
    pending.push(b)
  }

  const endPara = (force = false): Block[] => {
    const { para, marker } = flow
    const style = styles.get(para.style)
    const outline = para.outline ?? style?.outline ?? null
    const level = outline !== null && outline < 9 && !para.table ? outline + 1 : 0
    const made = flow.inline.blocks(
      (c, tabbed) => (level > 0 ? heading(level, unbold(c)) : paragraph(c, para.align, para.indent || tabbed)),
      para.align
    )
    flow.inline = new Inline()
    flow.marker = ''
    if (/^toc /.test(style?.name ?? '')) return []
    if (style?.name === 'title' && !title && made.length > 0) {
      title = made.map((b) => (b.content ?? []).map((n) => n.text ?? ' ').join('')).join(' ')
      return []
    }
    if (made.length === 0) return force ? [{ type: 'paragraph' }] : []
    if (para.listed && marker && level === 0 && !para.table) {
      flow.lines.push({ level: para.level, ordered: /[\p{L}\p{N}]/u.test(marker), blocks: made })
      return []
    }
    return made
  }
  const push = (blocks: Block[]): void => {
    if (blocks.length === 0) return
    flush()
    flow.out.push(...blocks)
  }
  const flush = (): void => {
    if (flow.lines.length > 0) flow.out.push(...nestList(flow.lines))
    flow.lines = []
  }

  const word = (w: string, n: number | null): void => {
    const on = n !== 0
    const s = state
    const mark = (key: keyof Marks, value: unknown): void => {
      s.marks = { ...s.marks, [key]: value }
    }
    if (SYMBOL[w] !== undefined) return put(SYMBOL[w])
    switch (w) {
      case 'ansicpg':
        codepage = pageName(n ?? 1252)
        return
      case 'mac':
        codepage = 'macintosh'
        return
      case 'pc':
      case 'pca':
        codepage = 'ibm866'
        return
      case 'uc':
        s.uc = n ?? 1
        return
      case 'u': {
        const code = (n ?? 0) < 0 ? (n ?? 0) + 65536 : (n ?? 0)
        // Characters outside the basic plane come in two halves.
        if (code >= 0xd800 && code < 0xdc00) half = String.fromCharCode(code)
        else {
          put(half + String.fromCharCode(code))
          half = ''
        }
        skipChars = s.uc
        return
      }
      case 'f':
        if (s.dest === 'fonttbl') fontAt = n ?? 0
        else s.font = n ?? 0
        return
      case 'fcharset':
        if (s.dest === 'fonttbl' && CHARSET[n ?? 0] && n !== 0) fonts.set(fontAt, CHARSET[n ?? 0])
        return
      case 'plain':
        s.marks = {}
        s.hidden = false
        return
      case 'b':
        return mark('bold', on)
      case 'i':
        return mark('italic', on)
      case 'ul':
      case 'uld':
      case 'uldb':
      case 'ulw':
        return mark('underline', on)
      case 'ulnone':
        return mark('underline', false)
      case 'strike':
      case 'striked':
        return mark('strike', on)
      case 'super':
        s.marks = { ...s.marks, superscript: on, subscript: false }
        return
      case 'sub':
        s.marks = { ...s.marks, subscript: on, superscript: false }
        return
      case 'nosupersub':
        s.marks = { ...s.marks, subscript: false, superscript: false }
        return
      case 'highlight':
        return mark('highlight', highlightByIndex(n ?? 0))
      case 'v':
      case 'deleted':
        s.hidden = on
        return
      case 's':
        if (s.dest === 'stylesheet') styleAt = n ?? 0
        else if (s.dest === 'text') flow.para.style = n ?? 0
        return
      case 'outlinelevel':
        if (s.dest === 'stylesheet') styleOutline = n
        else flow.para.outline = n
        return
      case 'pard':
        if (s.dest === 'text') flow.para = newPara()
        return
      case 'qc':
        flow.para.align = 'center'
        return
      case 'qr':
        flow.para.align = 'right'
        return
      case 'ql':
      case 'qj':
        flow.para.align = null
        return
      case 'fi':
        flow.para.indent = (n ?? 0) > 100
        return
      case 'ls':
        flow.para.listed = (n ?? 0) > 0
        return
      case 'ilvl':
        flow.para.level = Math.max(0, Math.min(8, n ?? 0))
        return
      case 'intbl':
        flow.para.table = true
        return
      case 'par':
      case 'sect': {
        if (s.dest !== 'text') return
        const made = endPara(w === 'par')
        if (flow.para.table) flow.cell.push(...made.filter((b) => b.content || b.type === 'image'))
        else push(made)
        return
      }
      case 'cell':
      case 'nestcell':
        flow.cell.push(...endPara())
        flow.cells.push(flow.cell)
        flow.cell = []
        return
      case 'row':
      case 'nestrow':
        push(tableRow(flow.cells))
        flow.cells = []
        return
      case 'line':
        if (s.dest === 'text') flow.inline.br()
        return
      case 'pngblip':
      case 'jpegblip':
        pict.known = true
        return
      case 'picwgoal':
        pict.wgoal = n ?? 0
        return
      case 'picscalex':
        pict.scale = n ?? 100
    }
  }

  /** A group with a purpose of its own. */
  const destination = (w: string, starred: boolean): boolean => {
    const s = state
    switch (w) {
      case 'fonttbl':
        s.dest = 'fonttbl'
        return true
      case 'stylesheet':
        s.dest = 'stylesheet'
        return true
      case 'info':
        s.dest = 'info'
        return true
      case 'title':
        if (s.dest === 'info') s.dest = 'title'
        return true
      case 'listtext':
      case 'pntext':
        if (s.dest === 'text') {
          s.dest = 'listtext'
          listText = ''
          onClose = () => (flow.marker = listText.trim())
        }
        return true
      case 'field': {
        const depth = links.length
        instruction = ''
        onClose = () => (links.length = depth)
        return true
      }
      case 'fldinst':
        s.dest = 'fldinst'
        instruction = ''
        return true
      case 'fldrslt': {
        const href = /HYPERLINK\s+"([^"]+)"/i.exec(instruction)?.[1]
        links.push(href ?? links[links.length - 1] ?? '')
        return true
      }
      case 'pict':
        if (s.dest === 'text') {
          s.dest = 'pict'
          pict = { nibbles: [], bin: null, wgoal: 0, scale: 100, known: false }
          onClose = () => {
            if (!pict.known) return
            const { nibbles } = pict
            const data = pict.bin ?? new Uint8Array(nibbles.length >> 1).map((_, k) => nibbles[k * 2] * 16 + nibbles[k * 2 + 1])
            const blob = pictureBlob(data)
            if (!blob) return
            const key = `p${images.size}`
            images.set(key, blob)
            // Text column of an A4 page, in twips.
            const pct = Math.round(((pict.wgoal * pict.scale) / 100 / 9355) * 100)
            flow.inline.image(key, '', pct >= 1 && pct < 97 ? pct : null)
          }
        }
        return true
      case 'shppict':
      case 'shpinst':
      case 'shptxt':
      case 'result':
      case 'ud':
        return true
      case 'footnote':
        if (s.dest === 'text') {
          const outer = flow
          flow = newFlow()
          s.marks = {}
          onClose = () => {
            push(endPara())
            flush()
            const id = `n${notes.size}`
            notes.set(id, flow.out.filter((b) => b.content))
            flow = outer
            flow.inline.text('*', { noteRef: id })
          }
        }
        return true
    }
    if (SKIP.has(w) || starred) {
      s.dest = 'skip'
      return true
    }
    return false
  }

  // --- Reader ---
  const len = bytes.length
  let i = 0
  let starred = false
  let fresh = false
  const latin = (from: number, to: number): string => String.fromCharCode(...bytes.subarray(from, to))
  while (i < len) {
    const c = bytes[i]
    if (c === 0x7b) {
      settle()
      skipChars = 0
      if (stack.length > 2000) throw new ImportError('damaged')
      stack.push({ state, onClose })
      state = { ...state }
      onClose = undefined
      fresh = true
      starred = false
      i++
      continue
    }
    if (c === 0x7d) {
      settle()
      skipChars = 0
      if (state.dest === 'stylesheet' && styleName) {
        const clean = styleName.replace(/;.*$/, '').trim().toLowerCase()
        const named = /^heading (\d)$/.exec(clean)
        styles.set(styleAt, { name: clean, outline: styleOutline ?? (named ? Number(named[1]) - 1 : null) })
        styleName = ''
        styleOutline = null
        styleAt = 0
      }
      onClose?.()
      const top = stack.pop()
      if (!top) break
      state = top.state
      onClose = top.onClose
      fresh = false
      i++
      continue
    }
    if (c === 0x5c) {
      const n = bytes[i + 1]
      const letter = (n >= 0x61 && n <= 0x7a) || (n >= 0x41 && n <= 0x5a)
      if (!letter) {
        i += 2
        if (n === 0x27) {
          const code = parseInt(latin(i, i + 2), 16)
          i += 2
          if (!Number.isNaN(code) && state.dest !== 'skip') byte(code)
        } else if (n === 0x2a) {
          starred = true
          continue
        } else if (n === 0x7e) {
          settle()
          put('\u00a0')
        } else if (n === 0x5f) {
          settle()
          put('\u2011')
        } else if (n === 0x5c || n === 0x7b || n === 0x7d) byte(n)
        else if (n === 0x0a || n === 0x0d) {
          settle()
          word('par', null)
        }
        fresh = false
        continue
      }
      let j = i + 1
      while (j < len && ((bytes[j] >= 0x61 && bytes[j] <= 0x7a) || (bytes[j] >= 0x41 && bytes[j] <= 0x5a))) j++
      const w = latin(i + 1, Math.min(j, i + 40))
      let k = j
      if (bytes[k] === 0x2d) k++
      while (k < len && bytes[k] >= 0x30 && bytes[k] <= 0x39) k++
      const num = k > j && !(k === j + 1 && bytes[j] === 0x2d) ? Number(latin(j, k)) : null
      if (num === null) k = j
      i = bytes[k] === 0x20 ? k + 1 : k
      if (w === 'bin') {
        const size = Math.max(0, num ?? 0)
        if (state.dest === 'pict') pict.bin = bytes.slice(i, i + size)
        i += size
        continue
      }
      settle()
      if (w !== 'u') skipChars = 0
      if (fresh && destination(w, starred)) {
        fresh = false
        starred = false
        continue
      }
      fresh = false
      starred = false
      if (state.dest !== 'skip') word(w, num)
      continue
    }
    i++
    if (c === 0x0a || c === 0x0d) continue
    fresh = false
    if (state.dest === 'skip') continue
    if (state.dest === 'pict') {
      const digit = c <= 0x39 ? c - 0x30 : (c | 0x20) - 0x57
      if (digit >= 0 && digit < 16) pict.nibbles.push(digit)
      continue
    }
    if (state.dest !== 'fonttbl' && state.dest !== 'info') byte(c)
  }
  settle()
  push(endPara())
  if (flow.cells.length > 0) push(tableRow(flow.cells))
  flush()
  return { name, title: title.trim(), blocks: flow.out, images, notes }
}

/** A heading is bold because it is one. */
function unbold(content: NonNullable<Block['content']>): NonNullable<Block['content']> {
  return content.map((n) => {
    const marks = n.marks?.filter((m) => m.type === 'noteRef')
    const { marks: _marks, ...rest } = n
    return marks?.length ? { ...rest, marks } : rest
  })
}
