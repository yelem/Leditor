/**
 * ProseMirror-document converters for the export formats: DOCX, FB2, EPUB.
 * Cover ordinary prose: paragraphs, headings, lists, quotes, scene breaks,
 * bold/italic/underline/strikethrough/code/links, pictures.
 */

import { randomUUID } from 'node:crypto'
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  ImageRun,
  ExternalHyperlink,
  HeadingLevel,
  AlignmentType,
  LineRuleType,
  convertMillimetersToTwip
} from 'docx'
import JSZip from 'jszip'
import type { ImageAsset } from './images'
import type { DocumentContent, ProseMirrorNode } from '@shared/project-types'
import {
  type ExportMeta,
  type ExportStyle,
  DEFAULT_EXPORT_STYLE,
  PAGE_SIZES_MM
} from '@shared/export-types'

export interface ExportSection {
  title: string
  content: DocumentContent
  /** How many parts it is inside of. */
  depth?: number
  /** A part (a folder) begins here: only its title, the chapters follow. */
  part?: boolean
}
export interface ExportUnit {
  title: string
  sections: ExportSection[]
}

/** Fallback family per CSS generic, when the stack starts with one. */
const GENERIC_FONTS: Record<string, string> = {
  serif: 'Times New Roman',
  'sans-serif': 'Arial',
  'system-ui': 'Arial',
  '-apple-system': 'Arial',
  monospace: 'Courier New',
  cursive: 'Comic Sans MS',
  fantasy: 'Arial'
}

/** First real family of a CSS stack — Word wants one name, not a fallback list. */
function primaryFont(cssStack: string): string {
  for (const part of cssStack.split(',')) {
    const name = part.trim().replace(/^["']|["']$/g, '')
    if (!name) continue
    const generic = GENERIC_FONTS[name.toLowerCase()]
    if (!generic) return name
  }
  const first = cssStack.split(',')[0]?.trim().toLowerCase() ?? ''
  return GENERIC_FONTS[first] ?? 'Times New Roman'
}

/** Strip characters that would break out of a CSS declaration. */
const cssSafe = (value: string): string => value.replace(/[{}<>;]/g, '')

/**
 * A CSS length/ratio written into the EPUB stylesheet. The export style is
 * typed, but it crosses IPC as plain JSON: a non-number here would be
 * interpolated into the stylesheet verbatim and could close the <style>.
 */
const cssNumber = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

/**
 * Only real web links survive into the exported book. A reader that follows
 * javascript:/file:/data: hrefs should not be handed one by us.
 */
function safeHref(href: string): string | null {
  try {
    const { protocol } = new URL(href)
    return protocol === 'http:' || protocol === 'https:' || protocol === 'mailto:' ? href : null
  } catch {
    return null
  }
}

interface Run {
  text: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  code?: boolean
  sup?: boolean
  sub?: boolean
  href?: string
  br?: boolean
}

/**
 * Characters XML 1.0 does not allow: control codes and unpaired surrogates.
 * Text pasted from elsewhere can carry them (Word's manual line break is a
 * vertical tab), and a single one makes a reader reject the whole EPUB/FB2 and
 * Word report unreadable content. Vertical tab and form feed read as spaces.
 */
const XML_INVALID =
  /[\u0000-\u0008\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g
const xmlSafe = (s: string): string => s.replace(/[\u000B\u000C]/g, ' ').replace(XML_INVALID, '')

const esc = (s: string): string =>
  xmlSafe(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escAttr = (s: string): string => esc(s).replace(/"/g, '&quot;')

/** Extract inline fragments from block content. */
function inlineRuns(nodes?: ProseMirrorNode[]): Run[] {
  const runs: Run[] = []
  const walk = (ns: ProseMirrorNode[]): void => {
    for (const n of ns) {
      if (n.type === 'hardBreak') {
        runs.push({ text: '', br: true })
        continue
      }
      if (typeof n.text === 'string') {
        const run: Run = { text: xmlSafe(n.text) }
        let dropped = false
        for (const m of n.marks ?? []) {
          if (m.type === 'bold') run.bold = true
          else if (m.type === 'italic') run.italic = true
          else if (m.type === 'underline') run.underline = true
          else if (m.type === 'strike') run.strike = true
          else if (m.type === 'code') run.code = true
          else if (m.type === 'superscript') run.sup = true
          else if (m.type === 'subscript') run.sub = true
          else if (m.type === 'link') run.href = m.attrs?.href as string
          // An edit the author has not accepted is not in the book yet.
          else if (m.type === 'insertion') dropped = true
        }
        if (!dropped && run.text) runs.push(run)
      }
      if (n.content) walk(n.content)
    }
  }
  walk(nodes ?? [])
  return runs
}

/**
 * A first-line indent is typed in the editor as leading tab characters.
 * Exported as literal tabs they become a stray tab character instead of a
 * paragraph indent, so they are stripped off the text here and re-applied as
 * a real first-line indent by each format.
 */
const INDENT_CM_PER_TAB = 1.25
const INDENT_MM_PER_TAB = INDENT_CM_PER_TAB * 10

/** Split leading tabs off the runs: they encode the first-line indent. */
function takeIndent(runs: Run[]): { tabs: number; runs: Run[] } {
  let tabs = 0
  const rest = [...runs]
  while (rest.length > 0) {
    const first = rest[0]
    if (first.br) break
    const match = /^	+/.exec(first.text)
    if (!match) break
    tabs += match[0].length
    const text = first.text.slice(match[0].length)
    if (text) {
      rest[0] = { ...first, text }
      break
    }
    rest.shift()
  }
  return { tabs, runs: rest }
}

/** Runs of a block with its leading tabs turned into an indent value. */
const indentedRuns = (nodes?: ProseMirrorNode[]): { tabs: number; runs: Run[] } =>
  takeIndent(inlineRuns(nodes))

/** Explicit alignment set in the editor (TextAlign extension), if any. */
function blockAlign(node: ProseMirrorNode): 'left' | 'center' | 'right' | 'justify' | null {
  const value = node.attrs?.textAlign
  return value === 'left' || value === 'center' || value === 'right' || value === 'justify'
    ? value
    : null
}

/** Inline style for a block: first-line indent + alignment. */
function blockStyle(node: ProseMirrorNode, tabs: number): string {
  const parts: string[] = []
  const align = blockAlign(node)
  if (tabs > 0) parts.push(`text-indent:${(INDENT_CM_PER_TAB * tabs).toFixed(2)}cm`)
  else if (align === 'center' || align === 'right') parts.push('text-indent:0')
  if (align) parts.push(`text-align:${align}`)
  return parts.length > 0 ? ` style="${parts.join(';')}"` : ''
}

const headingLevel = (n: ProseMirrorNode): number =>
  Math.min(3, Math.max(1, Number(n.attrs?.level ?? 1)))

const codeText = (n: ProseMirrorNode): string =>
  xmlSafe((n.content ?? []).map((c) => c.text ?? '').join(''))

// ---------- Lists (shared by DOCX and FB2, which have no nested lists) ----------

const LIST_TYPES = new Set(['bulletList', 'orderedList', 'taskList'])

interface ListLine {
  /** Nesting depth, 0 for the outer list. */
  level: number
  kind: 'bullet' | 'ordered' | 'task'
  /** "1.", "•", "☐"/"☑" — empty on an item's second and later blocks. */
  marker: string
  block: ProseMirrorNode
}

/** A list flattened to one line per block, nested lists one level deeper. */
function listLines(list: ProseMirrorNode, level = 0): ListLine[] {
  const kind = list.type === 'orderedList' ? 'ordered' : list.type === 'taskList' ? 'task' : 'bullet'
  const start = Number(list.attrs?.start) || 1
  const out: ListLine[] = []
  ;(list.content ?? []).forEach((item, i) => {
    const marker =
      kind === 'ordered' ? `${start + i}.` : kind === 'task' ? (item.attrs?.checked ? '☑' : '☐') : '•'
    let first = true
    for (const child of item.content ?? []) {
      if (LIST_TYPES.has(child.type)) {
        out.push(...listLines(child, level + 1))
      } else {
        out.push({ level, kind, marker: first ? marker : '', block: child })
        first = false
      }
    }
  })
  return out
}

/** Split runs at line breaks (FB2 has no line break inside a paragraph). */
function splitAtBreaks(runs: Run[]): Run[][] {
  const lines: Run[][] = [[]]
  for (const r of runs) {
    if (r.br) lines.push([])
    else lines[lines.length - 1].push(r)
  }
  return lines
}

// ---------- XHTML (for EPUB) ----------

function xhtmlInline(runs: Run[]): string {
  return runs
    .map((r) => {
      if (r.br) return '<br/>'
      let t = esc(r.text)
      if (r.code) t = `<code>${t}</code>`
      if (r.strike) t = `<s>${t}</s>`
      if (r.underline) t = `<u>${t}</u>`
      if (r.sup) t = `<sup>${t}</sup>`
      if (r.sub) t = `<sub>${t}</sub>`
      if (r.italic) t = `<em>${t}</em>`
      if (r.bold) t = `<strong>${t}</strong>`
      const href = r.href ? safeHref(r.href) : null
      if (href) t = `<a href="${escAttr(href)}">${t}</a>`
      return t
    })
    .join('')
}

// ---------- Pictures ----------

/** A picture's file name, alt text and width (percent of the text column). */
function pictureAttrs(node: ProseMirrorNode): {
  file: string
  alt: string
  widthPct: number | null
  align: 'left' | 'center' | 'right'
} {
  const src = String(node.attrs?.src ?? '')
  const width = Number(node.attrs?.width)
  const align = node.attrs?.align
  return {
    align: align === 'left' || align === 'right' ? align : 'center',
    file: src.replace(/^images\//, ''),
    alt: typeof node.attrs?.alt === 'string' ? node.attrs.alt : '',
    widthPct: Number.isFinite(width) && width > 0 ? Math.min(100, width) : null
  }
}

/** Pictures a unit uses, each once, in reading order (export has loaded them all). */
function unitPictures(unit: ExportUnit, images: Map<string, ImageAsset>): ImageAsset[] {
  const out = new Map<string, ImageAsset>()
  const walk = (nodes?: ProseMirrorNode[]): void => {
    for (const n of nodes ?? []) {
      if (n.type === 'image') {
        const asset = images.get(String(n.attrs?.src ?? ''))
        if (asset) out.set(asset.file, asset)
      } else walk(n.content)
    }
  }
  for (const sec of unit.sections) walk(sec.content.content)
  return [...out.values()]
}

/** FB2 binary ids must start with a letter; the hash name may not. */
const fb2ImageId = (file: string): string => `img-${file}`

function xhtmlBlock(node: ProseMirrorNode): string {
  switch (node.type) {
    case 'image': {
      const { file, alt, widthPct, align } = pictureAttrs(node)
      const style = widthPct ? ` style="width:${widthPct}%"` : ''
      const side = align === 'center' ? '' : ` style="text-align:${align}"`
      return `<div class="img"${side}><img src="images/${escAttr(file)}" alt="${escAttr(alt)}"${style}/></div>`
    }
    case 'paragraph': {
      const { tabs, runs } = indentedRuns(node.content)
      const s = xhtmlInline(runs)
      return `<p${blockStyle(node, tabs)}>${s || '\u00a0'}</p>`
    }
    case 'heading':
      return `<h${headingLevel(node)}>${xhtmlInline(
        indentedRuns(node.content).runs
      )}</h${headingLevel(node)}>`
    case 'blockquote':
      return `<blockquote>${(node.content ?? []).map(xhtmlBlock).join('')}</blockquote>`
    case 'bulletList':
      return `<ul>${(node.content ?? [])
        .map((li) => `<li>${(li.content ?? []).map(xhtmlBlock).join('')}</li>`)
        .join('')}</ul>`
    case 'orderedList': {
      const start = Number(node.attrs?.start) || 1
      return `<ol${start !== 1 ? ` start="${start}"` : ''}>${(node.content ?? [])
        .map((li) => `<li>${(li.content ?? []).map(xhtmlBlock).join('')}</li>`)
        .join('')}</ol>`
    }
    case 'taskList':
      // No checkbox in a book: the state is shown as ☑/☐ before the item.
      return `<ul class="tasks">${(node.content ?? [])
        .map((li) => {
          const mark: ProseMirrorNode = { type: 'text', text: li.attrs?.checked ? '☑ ' : '☐ ' }
          // The mark goes inside the first paragraph, not on a line of its own.
          const [first, ...rest] = li.content ?? []
          const blocks =
            first?.type === 'paragraph'
              ? [{ ...first, content: [mark, ...(first.content ?? [])] }, ...rest]
              : [{ type: 'paragraph', content: [mark] }, ...(li.content ?? [])]
          return `<li>${blocks.map(xhtmlBlock).join('')}</li>`
        })
        .join('')}</ul>`
    case 'horizontalRule':
      // In the text itself: readers are free to draw nothing for a line.
      return '<p class="break">* * *</p>'
    case 'codeBlock':
      return `<pre>${esc(codeText(node))}</pre>`
    default: {
      const { tabs, runs } = indentedRuns(node.content)
      const s = xhtmlInline(runs)
      return s ? `<p${blockStyle(node, tabs)}>${s}</p>` : ''
    }
  }
}

const sectionXhtml = (sec: ExportSection, style: ExportStyle): string => {
  if (sec.part) return `<h1 class="part">${esc(sec.title)}</h1>`
  const body = (sec.content.content ?? []).map(xhtmlBlock).join('\n')
  if (style.chapterTitle === 'none') return body
  const title =
    style.chapterTitle === 'centered'
      ? `<p class="chapter-title">${esc(sec.title)}</p>`
      : `<h1>${esc(sec.title)}</h1>`
  return `${title}\n${body}`
}

// ---------- FB2 ----------

function fb2Inline(runs: Run[]): string {
  return runs
    .map((r) => {
      // A break inside a title or list line: FB2 allows no element for it
      // there, so it reads as a space. Paragraphs split at breaks instead.
      if (r.br) return ' '
      let t = esc(r.text)
      if (r.code) t = `<code>${t}</code>`
      if (r.sup) t = `<sup>${t}</sup>`
      if (r.sub) t = `<sub>${t}</sub>`
      if (r.italic) t = `<emphasis>${t}</emphasis>`
      if (r.bold) t = `<strong>${t}</strong>`
      if (r.strike) t = `<strikethrough>${t}</strikethrough>`
      const href = r.href ? safeHref(r.href) : null
      if (href) t = `<a l:href="${escAttr(href)}">${t}</a>`
      return t
    })
    .join('')
}

function fb2Block(node: ProseMirrorNode): string {
  switch (node.type) {
    case 'image':
      return `<image l:href="#${escAttr(fb2ImageId(pictureAttrs(node).file))}"/>`
    case 'paragraph': {
      // FB2 has no indent attribute — readers indent every <p> themselves,
      // so the leading tabs are simply dropped. A line break has no element
      // inside <p> either: each line becomes a paragraph of its own.
      return splitAtBreaks(indentedRuns(node.content).runs)
        .map((line) => {
          const s = fb2Inline(line)
          return s.trim() ? `<p>${s}</p>` : '<empty-line/>'
        })
        .join('')
    }
    case 'heading':
      return `<subtitle>${fb2Inline(indentedRuns(node.content).runs)}</subtitle>`
    case 'blockquote':
      // <cite> holds no <image> in FB2: a picture inside a quote is left out.
      return `<cite>${(node.content ?? [])
        .filter((c) => c.type !== 'image')
        .map((c) => fb2Block(c))
        .join('')}</cite>`
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      // No lists in FB2: one paragraph per item, nesting shown by indenting.
      return listLines(node)
        .map((l) => {
          const pad = '\u00a0'.repeat(l.level * 4)
          const head = l.marker ? `${l.marker} ` : '  '
          return `<p>${pad}${esc(head)}${fb2Inline(inlineRuns(l.block.content))}</p>`
        })
        .join('')
    case 'horizontalRule':
      return '<empty-line/><p>* * *</p><empty-line/>'
    case 'codeBlock':
      return `<p><code>${esc(codeText(node))}</code></p>`
    default: {
      const s = fb2Inline(indentedRuns(node.content).runs)
      return s ? `<p>${s}</p>` : ''
    }
  }
}

/** <author> block shared by <title-info> and <document-info>. */
function fb2Author(meta: ExportMeta): string {
  const parts = [
    `<first-name>${esc(meta.authorFirstName)}</first-name>`,
    `<last-name>${esc(meta.authorLastName)}</last-name>`
  ]
  if (meta.homePage) parts.push(`<home-page>${esc(meta.homePage)}</home-page>`)
  return `<author>\n${parts.join('\n')}\n</author>`
}

export function buildFb2(unit: ExportUnit, meta: ExportMeta, images = new Map<string, ImageAsset>()): string {
  // Parts are sections around the sections of their chapters.
  const lines: string[] = []
  const open: number[] = []
  for (const sec of unit.sections) {
    while (open.length > 0 && open[open.length - 1] >= (sec.depth ?? 0)) {
      lines.push('</section>')
      open.pop()
    }
    const title = `<section><title><p>${esc(sec.title)}</p></title>`
    if (sec.part) {
      lines.push(title)
      open.push(sec.depth ?? 0)
    } else {
      lines.push(`${title}\n${(sec.content.content ?? []).map((b) => fb2Block(b)).join('\n')}</section>`)
    }
  }
  const sections = [...lines, ...open.map(() => '</section>')].join('\n')

  // A body <title> on top of a single section's own title renders as an extra
  // (empty) opening page in readers — it only earns its place when the file
  // holds several chapters.
  const bodyTitle = unit.sections.length > 1 ? `<title><p>${esc(unit.title)}</p></title>\n` : ''
  const author = fb2Author(meta)
  const now = new Date()
  const date = now.toISOString().slice(0, 10)
  const stamp = now.toISOString().replace('T', ' ').slice(0, 19)

  return `<?xml version="1.0" encoding="UTF-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description>
<title-info>
<genre>prose</genre>
${author}
<book-title>${esc(unit.title)}</book-title>
<date value="${date}">${date}</date>
<lang>${escAttr(meta.language)}</lang>
</title-info>
<document-info>
${author}
<date value="${date}">${stamp}</date>
<id>${randomUUID()}</id>
<version>1.0</version>
</document-info>
</description>
<body>
${bodyTitle}${sections}
</body>
${unitPictures(unit, images)
  .map(
    (img) =>
      `<binary id="${escAttr(fb2ImageId(img.file))}" content-type="${img.mime}">${img.data.toString('base64')}</binary>`
  )
  .join('\n')}
</FictionBook>`
}

// ---------- DOCX ----------

function runsToDocx(runs: Run[]): Array<TextRun | ExternalHyperlink> {
  return runs.map((r) => {
    if (r.br) return new TextRun({ text: '', break: 1 })
    const href = r.href ? safeHref(r.href) : null
    if (href) {
      return new ExternalHyperlink({
        link: href,
        children: [
          new TextRun({ text: r.text, style: 'Hyperlink', bold: r.bold, italics: r.italic, strike: r.strike })
        ]
      })
    }
    return new TextRun({
      text: r.text,
      bold: r.bold,
      italics: r.italic,
      underline: r.underline ? {} : undefined,
      strike: r.strike,
      superScript: r.sup,
      subScript: r.sub,
      font: r.code ? 'Courier New' : undefined
    })
  })
}

const DOCX_ALIGN = {
  left: AlignmentType.LEFT,
  center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT,
  justify: AlignmentType.JUSTIFIED
} as const

/**
 * Alignment of a text paragraph: what the editor says, or the export-wide
 * default (justified for prose) when the paragraph carries none.
 */
function docxAlign(
  node: ProseMirrorNode,
  style: ExportStyle
): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  const align = blockAlign(node)
  if (align) return DOCX_ALIGN[align]
  return style.justify ? AlignmentType.JUSTIFIED : undefined
}

/** Extra paragraph options carried down from the section level. */
interface DocxBlockOptions {
  /** Start this paragraph on a new page (chapter break). */
  pageBreakBefore?: boolean
  /** Inside a quote: moved in from the left. */
  quote?: boolean
  /** How many parts the chapter is inside of: its headings go under theirs. */
  depth?: number
  /** Pictures the export has loaded, by src. */
  images?: Map<string, ImageAsset>
  /** Width of the text column, px at 96 dpi (pictures are sized against it). */
  columnPx?: number
}

/** Ordinary text paragraph: leading tabs become a real first-line indent. */
function docxParagraph(
  node: ProseMirrorNode,
  style: ExportStyle,
  opts: DocxBlockOptions = {}
): Paragraph {
  const { tabs: typed, runs } = indentedRuns(node.content)
  const align = blockAlign(node)
  const tabs = typed || (style.firstLineIndent && !opts.quote && align !== 'center' && align !== 'right' ? 1 : 0)
  return new Paragraph({
    children: runsToDocx(runs),
    alignment: docxAlign(node, style),
    pageBreakBefore: opts.pageBreakBefore,
    indent:
      tabs > 0 || opts.quote
        ? {
            ...(tabs > 0 ? { firstLine: convertMillimetersToTwip(INDENT_MM_PER_TAB * tabs) } : {}),
            ...(opts.quote ? { left: convertMillimetersToTwip(INDENT_MM_PER_TAB) } : {})
          }
        : undefined
  })
}

/** Word's heading of a level, from 1; the deepest used is the sixth. */
const docxHeading = (level: number): (typeof HeadingLevel)[keyof typeof HeadingLevel] =>
  [
    HeadingLevel.HEADING_1,
    HeadingLevel.HEADING_2,
    HeadingLevel.HEADING_3,
    HeadingLevel.HEADING_4,
    HeadingLevel.HEADING_5,
    HeadingLevel.HEADING_6
  ][Math.min(level, 6) - 1]

function blockToDocx(
  node: ProseMirrorNode,
  style: ExportStyle,
  opts: DocxBlockOptions = {}
): Paragraph[] {
  switch (node.type) {
    case 'heading': {
      const heading = docxHeading(headingLevel(node) + (opts.depth ?? 0))
      const align = blockAlign(node)
      return [
        new Paragraph({
          heading,
          alignment: align ? DOCX_ALIGN[align] : undefined,
          pageBreakBefore: opts.pageBreakBefore,
          children: runsToDocx(indentedRuns(node.content).runs)
        })
      ]
    }
    case 'paragraph':
      return [docxParagraph(node, style, opts)]
    case 'image': {
      const asset = opts.images?.get(String(node.attrs?.src ?? ''))
      if (!asset) return []
      const { alt, widthPct, align } = pictureAttrs(node)
      const column = opts.columnPx ?? 600
      // A set width is a share of the column; otherwise the picture's own
      // size, but never wider than the column.
      const width = Math.max(1, Math.round(widthPct ? (column * widthPct) / 100 : Math.min(asset.width, column)))
      const height = Math.max(1, Math.round((width * asset.height) / asset.width))
      return [
        new Paragraph({
          alignment: DOCX_ALIGN[align],
          pageBreakBefore: opts.pageBreakBefore,
          keepLines: true,
          children: [
            new ImageRun({
              type: asset.mime === 'image/png' ? 'png' : 'jpg',
              data: asset.data,
              transformation: { width, height },
              altText: { name: asset.file, description: alt || undefined }
            })
          ]
        })
      ]
    }
    case 'blockquote':
      return (node.content ?? []).flatMap((child, i) =>
        blockToDocx(child, style, { ...opts, pageBreakBefore: opts.pageBreakBefore && i === 0, quote: true })
      )
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return listLines(node).map((l) => {
        const runs = runsToDocx(inlineRuns(l.block.content))
        // Word's own bullets for bullet items; numbers and task marks as
        // text, indented by level (no numbering definition to maintain).
        if (l.kind === 'bullet' && l.marker) {
          return new Paragraph({ bullet: { level: Math.min(l.level, 8) }, children: runs })
        }
        const step = convertMillimetersToTwip(6.35)
        return new Paragraph({
          indent: { left: step * (l.level + 1), hanging: l.marker ? step : 0 },
          children: l.marker ? [new TextRun({ text: `${l.marker}\t` }), ...runs] : runs
        })
      })
    case 'horizontalRule':
      return [
        new Paragraph({
          text: '* * *',
          alignment: AlignmentType.CENTER,
          pageBreakBefore: opts.pageBreakBefore
        })
      ]
    case 'codeBlock':
      return [
        new Paragraph({
          pageBreakBefore: opts.pageBreakBefore,
          // A newline inside a run reads as a space in Word: break explicitly.
          children: codeText(node)
            .split('\n')
            .map((line, i) => new TextRun({ text: line, font: 'Courier New', break: i > 0 ? 1 : undefined }))
        })
      ]
    default:
      return [docxParagraph(node, style, opts)]
  }
}

/** The language of the book as Word writes it ("ru" is "ru-RU"): it spells and hyphenates by this. */
function wordLanguage(code: string): { value?: string; eastAsia?: string } | undefined {
  try {
    const { language, region } = new Intl.Locale(code.trim()).maximize()
    const value = region ? `${language}-${region}` : language
    return ['ja', 'zh', 'ko'].includes(language) ? { value: 'en-US', eastAsia: value } : { value }
  } catch {
    return undefined
  }
}

/**
 * Document-wide styles from the chosen typography: Word otherwise falls back
 * to its own preset (Calibri 11pt, blue Heading 1), which has nothing to do
 * with how the text looks in the editor.
 */
function docxStyles(style: ExportStyle, language: string): NonNullable<ConstructorParameters<typeof Document>[0]['styles']> {
  const font = primaryFont(style.fontFamily)
  const size = Math.round(style.fontSizePt * 2) // docx sizes are half-points
  const line = Math.round(style.lineHeight * 240) // 240 twips = single spacing
  const spacing = {
    line,
    lineRule: LineRuleType.AUTO,
    before: Math.round(style.spaceBeforePt * 20), // 20 twips = 1pt
    after: Math.round(style.spaceAfterPt * 20)
  }
  const heading = (scale: number): { run: object; paragraph: object } => ({
    run: { font, size: Math.round(size * scale), bold: true, color: '000000' },
    paragraph: { spacing: { ...spacing, before: 240, after: 120 }, keepNext: true }
  })

  return {
    default: {
      document: { run: { font, size, color: '000000', language: wordLanguage(language) }, paragraph: { spacing } },
      heading1: heading(1.4),
      heading2: heading(1.2),
      heading3: heading(1.1),
      heading4: heading(1),
      heading5: heading(1),
      heading6: heading(1)
    }
  }
}

/** "First Last" from the metadata preset, or '' when no author is set. */
export const authorName = (meta: ExportMeta): string =>
  [meta.authorFirstName, meta.authorLastName].filter(Boolean).join(' ')

export async function buildDocx(
  unit: ExportUnit,
  style: ExportStyle,
  meta: ExportMeta,
  images = new Map<string, ImageAsset>()
): Promise<Buffer> {
  const children: Paragraph[] = []
  const page = PAGE_SIZES_MM[style.pageSize]
  const columnMm = page.width - (style.margins.left + style.margins.right) * 10
  const columnPx = Math.max(100, (columnMm * 96) / 25.4)

  unit.sections.forEach((sec, i) => {
    const newPage = i > 0
    const depth = sec.depth ?? 0
    if (sec.part) {
      // A page of its own, the title a third of the way down.
      children.push(
        new Paragraph({
          heading: style.chapterTitle === 'heading' ? docxHeading(depth + 1) : undefined,
          alignment: AlignmentType.CENTER,
          pageBreakBefore: newPage,
          spacing: { before: Math.round(convertMillimetersToTwip(page.height) * 0.25) },
          children: [new TextRun({ text: xmlSafe(sec.title), bold: true })]
        })
      )
      return
    }
    if (style.chapterTitle === 'heading') {
      children.push(
        new Paragraph({
          heading: docxHeading(depth + 1),
          pageBreakBefore: newPage,
          children: [new TextRun({ text: xmlSafe(sec.title) })]
        })
      )
    } else if (style.chapterTitle === 'centered') {
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          pageBreakBefore: newPage,
          spacing: { after: 240 },
          children: [new TextRun({ text: xmlSafe(sec.title), bold: true })]
        })
      )
    }

    // With no title line the page break moves onto the chapter's first block.
    const blocks = sec.content.content ?? []
    const breakOnFirst = style.chapterTitle === 'none' && newPage
    blocks.forEach((block, blockIndex) => {
      children.push(
        ...blockToDocx(block, style, {
          pageBreakBefore: breakOnFirst && blockIndex === 0,
          depth,
          images,
          columnPx
        })
      )
    })
  })

  const cm = (value: number): number => convertMillimetersToTwip(value * 10)
  const author = authorName(meta)
  const doc = new Document({
    // Justified prose without hyphenation stretches the word spacing — Word
    // hyphenates only when asked to.
    hyphenation: style.hyphenation ? { autoHyphenation: true } : undefined,
    title: xmlSafe(unit.title),
    // Left out, the library writes "Un-named" there.
    creator: xmlSafe(author),
    lastModifiedBy: xmlSafe(author),
    description: meta.homePage || undefined,
    styles: docxStyles(style, meta.language),
    sections: [
      {
        properties: {
          page: {
            size: {
              width: convertMillimetersToTwip(page.width),
              height: convertMillimetersToTwip(page.height)
            },
            margin: {
              top: cm(style.margins.top),
              bottom: cm(style.margins.bottom),
              left: cm(style.margins.left),
              right: cm(style.margins.right)
            }
          }
        },
        children
      }
    ]
  })
  return Packer.toBuffer(doc)
}

// ---------- EPUB ----------

const chapterDoc = (sec: ExportSection, style: ExportStyle, lang: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${escAttr(lang)}" lang="${escAttr(
    lang
  )}"><head>
<meta charset="utf-8"/><title>${esc(sec.title.trim() || '…')}</title>
<link rel="stylesheet" type="text/css" href="style.css"/>
</head><body>
${sectionXhtml(sec, style)}
</body></html>`

export async function buildEpub(
  unit: ExportUnit,
  style: ExportStyle,
  meta: ExportMeta,
  images = new Map<string, ImageAsset>()
): Promise<Buffer> {
  const zip = new JSZip()
  const uid = `urn:uuid:${randomUUID()}`
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`
  )
  zip.file(
    'OEBPS/style.css',
    // Typography follows the export settings (the editor's by default).
    // Leading tabs of a paragraph are an inline text-indent; one for every
    // paragraph is there only when asked for.
    `body{font-family:${cssSafe(style.fontFamily)};` +
      `font-size:${cssNumber(style.fontSizePt, DEFAULT_EXPORT_STYLE.fontSizePt)}pt;` +
      `line-height:${cssNumber(style.lineHeight, DEFAULT_EXPORT_STYLE.lineHeight)};margin:1em}` +
      `h1{font-size:1.4em}` +
      `p{margin:${cssNumber(style.spaceBeforePt, DEFAULT_EXPORT_STYLE.spaceBeforePt)}pt 0 ` +
      `${cssNumber(style.spaceAfterPt, DEFAULT_EXPORT_STYLE.spaceAfterPt)}pt` +
      `${style.justify ? ';text-align:justify' : ''}}` +
      (style.firstLineIndent ? `p{text-indent:${INDENT_CM_PER_TAB}cm}li p,blockquote p,p.chapter-title,p.break{text-indent:0}` : '') +
      // Hyphenation needs the language on <html> (set in chapterDoc) to work.
      (style.hyphenation
        ? `body,p{-webkit-hyphens:auto;-epub-hyphens:auto;-moz-hyphens:auto;hyphens:auto;` +
          `-webkit-hyphenate-limit-before:3;-webkit-hyphenate-limit-after:3}`
        : `body,p{-webkit-hyphens:none;-epub-hyphens:none;hyphens:none}`) +
      `h1.part{text-align:center;margin:30% 0 1em}` +
      `p.chapter-title{text-align:center;font-weight:bold;margin:1em 0}` +
      `p.break{text-align:center;text-indent:0;margin:1em 0}` +
      `ul.tasks{list-style:none;padding-left:0}` +
      `div.img{text-align:center;margin:1em 0;text-indent:0}div.img img{max-width:100%;height:auto}`
  )

  const pictures = unitPictures(unit, images)
  pictures.forEach((img) => zip.file(`OEBPS/images/${img.file}`, img.data))

  const chapters = unit.sections.map((sec, i) => ({
    id: `ch${i + 1}`,
    file: `ch${i + 1}.xhtml`,
    title: sec.title.trim() || unit.title,
    depth: sec.depth ?? 0
  }))
  unit.sections.forEach((sec, i) =>
    zip.file(`OEBPS/${chapters[i].file}`, chapterDoc(sec, style, meta.language))
  )

  const manifestItems = [
    ...chapters.map((c) => `<item id="${c.id}" href="${c.file}" media-type="application/xhtml+xml"/>`),
    ...pictures.map((img, i) => `<item id="img${i + 1}" href="images/${escAttr(img.file)}" media-type="${img.mime}"/>`)
  ].join('\n')
  const spineItems = chapters.map((c) => `<itemref idref="${c.id}"/>`).join('\n')

  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z')
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${escAttr(meta.language)}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:title>${esc(unit.title)}</dc:title>
<dc:language>${esc(meta.language)}</dc:language>
<dc:identifier id="bookid">${uid}</dc:identifier>
<dc:date>${now.slice(0, 10)}</dc:date>
<meta property="dcterms:modified">${now}</meta>
${authorName(meta) ? `<dc:creator id="author">${esc(authorName(meta))}</dc:creator>
<meta refines="#author" property="role" scheme="marc:relators">aut</meta>` : ''}
${meta.homePage ? `<dc:source>${esc(meta.homePage)}</dc:source>` : ''}
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
<item id="css" href="style.css" media-type="text/css"/>
${manifestItems}
</manifest>
<spine toc="ncx">
${spineItems}
</spine>
</package>`
  )

  // Every entry stays open until one that is not deeper comes.
  const navLines: string[] = []
  const contents: string[] = []
  const openNav: number[] = []
  chapters.forEach((c, i) => {
    // A deeper one than the last opens a list inside its entry.
    if (openNav.length > 0 && openNav[openNav.length - 1] < c.depth) contents.push('<ol>')
    else if (openNav.length > 0) contents.push('</li>')
    let left = 0
    while (openNav.length > 0 && openNav[openNav.length - 1] >= c.depth) {
      navLines.push('</navPoint>')
      openNav.pop()
      if (left++ > 0) contents.push('</ol></li>')
    }
    contents.push(`<li><a href="${c.file}">${esc(c.title)}</a>`)
    navLines.push(
      `<navPoint id="nav${i + 1}" playOrder="${i + 1}"><navLabel><text>${esc(c.title)}</text></navLabel>` +
        `<content src="${c.file}"/>`
    )
    openNav.push(c.depth)
  })
  const contentsList = [...contents, openNav.length > 0 ? `</li>${'</ol></li>'.repeat(openNav.length - 1)}` : ''].join('\n')
  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escAttr(meta.language)}" lang="${escAttr(meta.language)}"><head>
<meta charset="utf-8"/><title>${esc(unit.title)}</title>
</head><body>
<nav epub:type="toc"><ol>
${contentsList}
</ol></nav>
</body></html>`
  )

  const navPoints = [...navLines, ...openNav.map(() => '</navPoint>')].join('\n')

  zip.file(
    'OEBPS/toc.ncx',
    `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="${uid}"/></head>
<docTitle><text>${esc(unit.title)}</text></docTitle>
<navMap>
${navPoints}
</navMap>
</ncx>`
  )

  return zip.generateAsync({ type: 'nodebuffer' })
}
