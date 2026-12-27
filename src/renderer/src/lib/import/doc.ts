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

/**
 * Word 97-2003 documents (.doc): a small file system (compound file) with the
 * text and its formatting in binary tables. Read as the format's published
 * description ([MS-CFB], [MS-DOC]) has it: text, paragraph styles, bold,
 * italic and the like, footnotes, PNG and JPEG pictures.
 */

const FREE = 0xfffffffa

class Bin {
  private view: DataView
  constructor(public bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }
  get length(): number {
    return this.bytes.length
  }
  private check(at: number, size: number): void {
    if (at < 0 || at + size > this.bytes.length) throw new ImportError('damaged')
  }
  u8(at: number): number {
    this.check(at, 1)
    return this.bytes[at]
  }
  u16(at: number): number {
    this.check(at, 2)
    return this.view.getUint16(at, true)
  }
  u32(at: number): number {
    this.check(at, 4)
    return this.view.getUint32(at, true)
  }
  i16(at: number): number {
    this.check(at, 2)
    return this.view.getInt16(at, true)
  }
  slice(at: number, size: number): Bin {
    this.check(at, size)
    return new Bin(this.bytes.subarray(at, at + size))
  }
}

/** The named streams of a compound file. */
function readStreams(bytes: Uint8Array): Map<string, Bin> {
  const file = new Bin(bytes)
  const sectorSize = 1 << file.u16(30)
  const miniSize = 1 << file.u16(32)
  if (sectorSize < 512 || sectorSize > 4096) throw new ImportError('damaged')
  const offset = (n: number): number => (n + 1) * sectorSize
  const limit = Math.ceil(file.length / sectorSize) + 1

  const fatSectors: number[] = []
  for (let i = 0; i < 109; i++) fatSectors.push(file.u32(76 + i * 4))
  let difat = file.u32(68)
  for (let guard = 0; difat < FREE && guard < limit; guard++) {
    for (let i = 0; i < sectorSize / 4 - 1; i++) fatSectors.push(file.u32(offset(difat) + i * 4))
    difat = file.u32(offset(difat) + sectorSize - 4)
  }
  const fat: number[] = []
  for (const s of fatSectors) {
    if (s >= FREE) continue
    for (let i = 0; i < sectorSize / 4; i++) fat.push(offset(s) + i * 4 + 4 <= file.length ? file.u32(offset(s) + i * 4) : FREE)
  }
  const join = (parts: Uint8Array[]): Uint8Array => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
    let at = 0
    for (const p of parts) {
      out.set(p, at)
      at += p.length
    }
    return out
  }
  const chain = (start: number): Uint8Array => {
    const parts: Uint8Array[] = []
    for (let s = start, guard = 0; s < FREE; s = fat[s] ?? FREE) {
      if (++guard > limit) throw new ImportError('damaged')
      parts.push(bytes.subarray(offset(s), offset(s) + sectorSize))
    }
    return join(parts)
  }

  const dir = new Bin(chain(file.u32(48)))
  const cutoff = file.u32(56)
  const entries: Array<{ name: string; type: number; start: number; size: number }> = []
  for (let at = 0; at + 128 <= dir.length; at += 128) {
    const nameLen = Math.min(64, dir.u16(at + 64))
    let name = ''
    for (let i = 0; i + 2 < nameLen; i += 2) name += String.fromCharCode(dir.u16(at + i))
    entries.push({ name, type: dir.u8(at + 66), start: dir.u32(at + 116), size: dir.u32(at + 120) })
  }
  const root = entries.find((e) => e.type === 5)
  const mini = root && root.start < FREE ? chain(root.start) : new Uint8Array()
  const miniFat = file.u32(60) < FREE ? new Bin(chain(file.u32(60))) : null

  const streams = new Map<string, Bin>()
  for (const e of entries) {
    if (e.type !== 2 || streams.has(e.name)) continue
    let data: Uint8Array
    if (e.size < cutoff && miniFat) {
      const parts: Uint8Array[] = []
      for (let s = e.start, guard = 0; s < FREE; s = s * 4 + 4 <= miniFat.length ? miniFat.u32(s * 4) : FREE) {
        if (++guard > miniFat.length) throw new ImportError('damaged')
        parts.push(mini.subarray(s * miniSize, (s + 1) * miniSize))
      }
      data = join(parts)
    } else data = e.start < FREE ? chain(e.start) : new Uint8Array()
    streams.set(e.name, new Bin(data.subarray(0, e.size)))
  }
  return streams
}

type Sprm = { code: number; at: number; size: number }

/** The property changes in a run of them. */
function* sprms(data: Bin): Generator<Sprm> {
  let at = 0
  while (at + 2 <= data.length) {
    const code = data.u16(at)
    at += 2
    const kind = code >> 13
    let size = [1, 1, 2, 4, 2, 2, 0, 3][kind]
    if (kind === 6) {
      if (at >= data.length) return
      if (code === 0xd608) {
        if (at + 2 > data.length) return
        size = data.u16(at) + 1
      } else size = data.u8(at) + 1
      // Tab stops longer than a byte can say; nothing after them matters here.
      if (code === 0xc615 && data.u8(at) === 255) return
    }
    if (at + size > data.length) return
    yield { code, at, size }
    at += size
  }
}

type Run = Marks & { hidden?: boolean; special?: boolean; picture?: number; deleted?: boolean }

/** On, off, "as in the style", "not as in the style". */
const toggle = (v: number, style: boolean | undefined): boolean => (v === 0x80 ? !!style : v === 0x81 ? !style : v !== 0)

function applyRun(run: Run, data: Bin, style: Run): void {
  for (const { code, at } of sprms(data)) {
    switch (code) {
      case 0x0835:
        run.bold = toggle(data.u8(at), style.bold)
        break
      case 0x0836:
        run.italic = toggle(data.u8(at), style.italic)
        break
      case 0x0837:
      case 0x2a53:
        run.strike = toggle(data.u8(at), style.strike)
        break
      case 0x083c:
        run.hidden = toggle(data.u8(at), style.hidden)
        break
      case 0x0800:
        run.deleted = toggle(data.u8(at), false)
        break
      case 0x0855:
        run.special = data.u8(at) === 1
        break
      case 0x2a3e:
        run.underline = data.u8(at) !== 0
        break
      case 0x2a48:
        run.superscript = data.u8(at) === 1
        run.subscript = data.u8(at) === 2
        break
      case 0x2a0c:
        run.highlight = highlightByIndex(data.u8(at))
        break
      case 0x6a03:
        run.picture = data.u32(at)
        break
    }
  }
}

interface ParaProps {
  align: Align
  firstLine: number
  outline: number
  table: boolean
  rowEnd: boolean
  list: number
  level: number
}

function applyPara(p: ParaProps, data: Bin): void {
  for (const { code, at } of sprms(data)) {
    switch (code) {
      case 0x2403:
      case 0x2461: {
        const v = data.u8(at)
        p.align = v === 1 ? 'center' : v === 2 ? 'right' : null
        break
      }
      case 0x8411:
      case 0x8460:
        p.firstLine = data.i16(at)
        break
      case 0x2640:
        p.outline = data.u8(at)
        break
      case 0x2416:
        p.table = data.u8(at) === 1
        break
      case 0x2417:
        p.rowEnd = data.u8(at) === 1
        break
      case 0x460b:
        p.list = data.i16(at)
        break
      case 0x260a:
        p.level = data.u8(at)
        break
    }
  }
}

interface Style {
  sti: number
  base: number
  para: Bin | null
  run: Bin | null
}

export function parseDoc(name: string, bytes: Uint8Array): ParsedFile {
  const streams = readStreams(bytes)
  const main = streams.get('WordDocument')
  if (!main) {
    const other = ['Workbook', 'Book', 'PowerPoint Document'].some((n) => streams.has(n))
    throw new ImportError(streams.has('EncryptedPackage') ? 'protected' : other ? 'unsupported' : 'damaged')
  }
  if (main.u16(0) !== 0xa5ec && main.u16(0) !== 0xa5dc) throw new ImportError('damaged')
  // Word 95 and earlier keep everything differently.
  if (main.u16(2) < 0xc1) throw new ImportError('oldWord')
  const flags = main.u16(10)
  if (flags & 0x100) throw new ImportError('protected')
  const table = streams.get(flags & 0x200 ? '1Table' : '0Table')
  if (!table) throw new ImportError('damaged')

  const ccp = (i: number): number => main.u32(64 + i * 4)
  const [ccpText, ccpFtn, ccpHdd, ccpMcr, ccpAtn] = [ccp(3), ccp(4), ccp(5), ccp(6), ccp(7)]
  const part = (i: number): Bin | null => {
    const [fc, lcb] = [main.u32(154 + i * 8), main.u32(158 + i * 8)]
    return lcb > 0 && fc + lcb <= table.length ? table.slice(fc, lcb) : null
  }

  // --- Pieces: where each stretch of text lies in the file ---
  const clx = part(33)
  if (!clx) throw new ImportError('damaged')
  let at = 0
  while (clx.u8(at) === 1) at += 3 + clx.u16(at + 1)
  if (clx.u8(at) !== 2) throw new ImportError('damaged')
  const plc = clx.slice(at + 5, clx.u32(at + 1))
  const count = Math.floor((plc.length - 4) / 12)
  const pieces: Array<{ from: number; to: number; fc: number; wide: boolean }> = []
  for (let i = 0; i < count; i++) {
    const fc = plc.u32((count + 1) * 4 + i * 8 + 2)
    const narrow = (fc & 0x40000000) !== 0
    const pos = fc & 0x3fffffff
    pieces.push({ from: plc.u32(i * 4), to: plc.u32(i * 4 + 4), fc: narrow ? pos >>> 1 : pos, wide: !narrow })
  }

  // --- Lists: which are numbered ---
  const listLevels = new Map<number, number[]>()
  const listOf: number[] = []
  const lists = part(73)
  const uses = part(74)
  if (lists && uses) {
    try {
      const n = lists.u16(0)
      // The levels lie right after the table, outside its stated length.
      const all = table.slice(main.u32(154 + 73 * 8), table.length - main.u32(154 + 73 * 8))
      let pos = 2 + n * 28
      for (let i = 0; i < n; i++) {
        const head = 2 + i * 28
        const formats: number[] = []
        for (let l = 0; l < (all.u8(head + 26) & 1 ? 1 : 9); l++) {
          formats.push(all.u8(pos + 4))
          pos += 28 + all.u8(pos + 24) + all.u8(pos + 25)
          pos += 2 + all.u16(pos) * 2
        }
        listLevels.set(all.u32(head), formats)
      }
      for (let i = 0; i < uses.u32(0); i++) listOf.push(uses.u32(4 + i * 16))
    } catch {
      // Without it the lists have bullets.
    }
  }
  /** 23 is a bullet, 255 is nothing. */
  const isNumbered = (list: number, level: number): boolean => {
    const format = listLevels.get(listOf[list - 1])?.[level]
    return format !== undefined && format !== 23 && format !== 255
  }

  // --- Styles ---
  const styles: Array<Style | null> = []
  const stsh = part(1)
  if (stsh) {
    const head = stsh.u16(0)
    const total = stsh.u16(2)
    const baseSize = stsh.u16(4)
    let pos = 2 + head
    for (let i = 0; i < total && pos + 2 <= stsh.length; i++) {
      const size = stsh.u16(pos)
      pos += 2
      if (size === 0) {
        styles.push(null)
        continue
      }
      try {
        const std = stsh.slice(pos, size)
        const kind = std.u16(2) & 0xf
        let up = baseSize + 2 + (std.u16(baseSize) + 1) * 2
        const upx = (): Bin => {
          if (up % 2) up++
          const n = std.u16(up)
          const out = std.slice(up + 2, n)
          up += 2 + n
          return out
        }
        const para = kind === 1 ? upx() : null
        const run = kind === 1 || kind === 2 ? upx() : null
        styles.push({
          sti: std.u16(0) & 0xfff,
          base: std.u16(2) >> 4,
          para: para && para.length >= 2 ? para.slice(2, para.length - 2) : null,
          run
        })
      } catch {
        styles.push(null)
      }
      pos += size
    }
  }
  const styleCache = new Map<number, { run: Run; para: ParaProps; sti: number }>()
  const styleOf = (id: number): { run: Run; para: ParaProps; sti: number } => {
    const hit = styleCache.get(id)
    if (hit) return hit
    const line: Style[] = []
    for (let i = id, guard = 0; i !== 0xfff && guard < 20; guard++) {
      const s = styles[i]
      if (!s) break
      line.unshift(s)
      i = s.base
    }
    const run: Run = {}
    const para: ParaProps = { align: null, firstLine: 0, outline: 9, table: false, rowEnd: false, list: 0, level: 0 }
    let sti = 0
    for (const s of line) {
      if (s.para) applyPara(para, s.para)
      if (s.run) applyRun(run, s.run, { ...run })
      sti = s.sti
      // Built-in headings are numbered 1 to 9 in every language of Word.
      if (sti >= 1 && sti <= 9) para.outline = Math.min(para.outline, sti - 1)
    }
    const made = { run, para, sti }
    styleCache.set(id, made)
    return made
  }

  // --- Formatting pages: sorted runs of file positions ---
  interface Fkp {
    from: number
    to: number
    props: Bin | null
    style: number
  }
  const readFkps = (index: number, isPara: boolean): Fkp[] => {
    const bte = part(index)
    const out: Fkp[] = []
    if (!bte) return out
    const n = Math.floor((bte.length - 4) / 8)
    for (let i = 0; i < n; i++) {
      const start = (bte.u32((n + 1) * 4 + i * 4) & 0x3fffff) * 512
      if (start + 512 > main.length) continue
      const page = main.slice(start, 512)
      const runs = page.u8(511)
      for (let r = 0; r < runs; r++) {
        const item: Fkp = { from: page.u32(r * 4), to: page.u32(r * 4 + 4), props: null, style: 0 }
        const ref = page.u8((runs + 1) * 4 + r * (isPara ? 13 : 1)) * 2
        try {
          if (ref > 0 && isPara) {
            const cb = page.u8(ref)
            const [from, size] = cb === 0 ? [ref + 2, page.u8(ref + 1) * 2] : [ref + 1, cb * 2 - 1]
            item.style = page.u16(from)
            item.props = page.slice(from + 2, Math.max(0, size - 2))
          } else if (ref > 0) item.props = page.slice(ref + 1, page.u8(ref))
        } catch {
          // A damaged entry leaves its text without formatting.
        }
        out.push(item)
      }
    }
    return out.sort((a, b) => a.from - b.from)
  }
  const chars = readFkps(12, false)
  const paras = readFkps(13, true)
  const find = (list: Fkp[], fc: number): Fkp | null => {
    let [lo, hi] = [0, list.length - 1]
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (fc < list[mid].from) hi = mid - 1
      else if (fc >= list[mid].to) lo = mid + 1
      else return list[mid]
    }
    return null
  }

  const images = new Map<string, Blob>()
  const notes = new Map<string, Block[]>()
  const data = streams.get('Data')
  let title = ''

  const addPicture = (loc: number): string | null => {
    if (!data || loc + 4 > data.length) return null
    const size = Math.min(data.u32(loc), data.length - loc)
    const block = data.bytes.subarray(loc, loc + size)
    for (let i = 0; i + 8 < block.length; i++) {
      const png = block[i] === 0x89 && block[i + 1] === 0x50 && block[i + 2] === 0x4e && block[i + 3] === 0x47
      const jpg = block[i] === 0xff && block[i + 1] === 0xd8 && block[i + 2] === 0xff
      if (!png && !jpg) continue
      const blob = pictureBlob(block.slice(i))
      if (!blob) return null
      const key = `p${images.size}`
      images.set(key, blob)
      return key
    }
    return null
  }

  // --- Notes: positions of the references, and where each text lies ---
  const refs = new Map<number, { id: string; from: number; to: number }>()
  const noteParts = (refPart: number, textPart: number, base: number, prefix: string): void => {
    const [r, t] = [part(refPart), part(textPart)]
    if (!r || !t) return
    const n = Math.floor((r.length - 4) / 6)
    for (let i = 0; i < n && (i + 2) * 4 <= t.length; i++) {
      refs.set(r.u32(i * 4), { id: `${prefix}${i}`, from: base + t.u32(i * 4), to: base + t.u32(i * 4 + 4) })
    }
  }
  noteParts(2, 3, ccpText, 'f')
  noteParts(46, 47, ccpText + ccpFtn + ccpHdd + ccpMcr + ccpAtn, 'e')

  const cp1252 = new TextDecoder('windows-1252')

  const read = (from: number, to: number): Block[] => {
    const out: Block[] = []
    let lines: ListLine[] = []
    let cells: Block[][] = []
    let cell: Block[] = []
    /** Text waits for the end of the paragraph: its style stands there. */
    let runs: Array<{ text: string; char: Fkp | null; cp: number }> = []
    const fields: Array<{ code: string; shown: boolean }> = []

    const flush = (): void => {
      out.push(...nestList(lines))
      lines = []
    }
    const endPara = (fc: number, mark: number): void => {
      const own = find(paras, fc)
      const style = styleOf(own?.style ?? 0)
      const para = { ...style.para }
      if (own?.props) applyPara(para, own.props)
      const level = para.outline < 9 && !para.table ? para.outline + 1 : 0
      const inline = new Inline()
      for (const r of runs) {
        const run: Run = { ...style.run }
        if (r.char?.props) applyRun(run, r.char.props, style.run)
        if (run.hidden || run.deleted) continue
        const { hidden: _h, special, picture, deleted: _d, ...props } = run
        for (const ch of r.text.split(/([\u0001-\u0008\u000b\u000c\u000e\u0013-\u0015\u001e\u001f\u0028])/)) {
          if (!ch) continue
          const shown = fields.every((f) => f.shown)
          const href = fields.map((f) => /^\s*HYPERLINK\s+"([^"]+)"/i.exec(f.code)?.[1]).find(Boolean)
          const marks: Marks = level > 0 ? {} : href ? { ...props, href, underline: false } : props
          if (ch === '\u0013') fields.push({ code: '', shown: false })
          else if (ch === '\u0014') {
            if (fields.length > 0) fields[fields.length - 1].shown = true
          } else if (ch === '\u0015') fields.pop()
          else if (!shown) fields[fields.length - 1].code += ch
          else if (ch === '\u0002' && special) {
            const ref = refs.get(r.cp)
            if (ref && from === 0) inline.text('*', { noteRef: ref.id })
          } else if (ch === '\u0001' && special) {
            const key = picture !== undefined ? addPicture(picture) : null
            if (key) inline.image(key)
          } else if (ch === '\u000b') inline.br()
          else if (ch === '\u001e') inline.text('\u2011', marks)
          else if (ch === '\u0028' && special) inline.text('*', marks)
          else if (ch === '\u0028' || ch > '\u001f') inline.text(ch, marks)
          else if (ch === '\t') inline.text(ch, marks)
        }
      }
      runs = []
      const text = inline.blocks(
        (c, tabbed) => (level > 0 ? heading(level, c) : paragraph(c, para.align, para.firstLine > 100 || tabbed)),
        para.align
      )
      // Built-in styles: 19 to 27 are lines of the contents, 62 is the title.
      if (style.sti >= 19 && style.sti <= 27) return
      if (style.sti === 62 && !title && from === 0) {
        title = text.map((b) => (b.content ?? []).map((n) => n.text ?? ' ').join('')).join(' ').trim()
        return
      }
      if (mark === 7 || para.table) {
        if (para.rowEnd) {
          flush()
          out.push(...tableRow(cells))
          cells = []
          cell = []
          return
        }
        cell.push(...text)
        if (mark === 7) {
          cells.push(cell)
          cell = []
        }
        return
      }
      if (para.list > 0 && level === 0 && text.some((b) => b.content)) {
        lines.push({ level: para.level, ordered: isNumbered(para.list, para.level), blocks: text })
        return
      }
      flush()
      out.push(...(text.length > 0 ? text : [{ type: 'paragraph' }]))
    }

    let lastFc = 0
    for (const p of pieces) {
      const [a, b] = [Math.max(from, p.from), Math.min(to, p.to)]
      if (a >= b) continue
      const step = p.wide ? 2 : 1
      let cp = a
      while (cp < b) {
        const fc = p.fc + (cp - p.from) * step
        const char = find(chars, fc)
        // As far as the formatting stays the same.
        const stop = Math.min(b, char ? cp + Math.max(1, Math.ceil((char.to - fc) / step)) : b)
        const raw = main.slice(fc, (stop - cp) * step).bytes
        let text = ''
        if (p.wide) for (let i = 0; i + 1 < raw.length; i += 2) text += String.fromCharCode(raw[i] | (raw[i + 1] << 8))
        else text = cp1252.decode(raw)
        let start = 0
        for (let i = 0; i < text.length; i++) {
          const code = text.charCodeAt(i)
          // A note's reference is alone in its run: its position is the key.
          if (code !== 13 && code !== 7) continue
          if (i > start) runs.push({ text: text.slice(start, i), char, cp: cp + start })
          endPara(fc + i * step, code)
          start = i + 1
        }
        if (start < text.length) runs.push({ text: text.slice(start), char, cp: cp + start })
        lastFc = fc + (text.length - 1) * step
        cp = stop
      }
    }
    if (runs.length > 0) endPara(lastFc, 13)
    flush()
    return out
  }

  const blocks = read(0, ccpText)
  for (const ref of refs.values()) notes.set(ref.id, read(ref.from, ref.to).filter((b) => b.content))
  return { name, title, blocks, images, notes }
}
