import { type Block, ImportError, type ParsedFile, blockText } from './model'
import { decodeHtml, decodeXml } from './encoding'
import { dataPicture, htmlBlocks } from './html'
import { joinTitle, plainTitle } from './titles'
import { all, attr, kid, kids, mustXml, parseXml, pictureBlob } from './xml'
import { Archive, resolvePath } from './zip'

interface TocEntry {
  path: string
  id: string
  title: string
  level: number
}

/** XHTML with a mistake in it is still readable as HTML. */
function parsePage(text: string): Document {
  const strict = parseXml(text)
  if (strict && strict.documentElement.localName === 'html') return strict
  // An empty <title/> or <a/> would swallow the page in HTML.
  const loose = text.replace(/<(title|a|div|span|p|script|style|i|b|em|strong)\b([^<>]*?)\/>/gi, '<$1$2></$1>')
  return new DOMParser().parseFromString(loose, 'text/html')
}

export async function parseEpub(name: string, bytes: Uint8Array): Promise<ParsedFile> {
  const zip = await Archive.open(bytes)
  const text = async (path: string): Promise<string | null> => {
    const data = await zip.read(path)
    return data && decodeXml(data)
  }

  // Encrypted text means copy protection; encrypted fonts only are common and harmless.
  const encryption = await text('META-INF/encryption.xml')
  const locked = encryption ? all(mustXml(encryption), 'CipherReference').map((c) => attr(c, 'URI') ?? '') : []
  if (locked.some((u) => /\.x?html?$/i.test(u))) throw new ImportError('protected')

  const container = await text('META-INF/container.xml')
  const opfPath =
    (container && attr(all(mustXml(container), 'rootfile')[0], 'full-path')) || zip.names.find((n) => /\.opf$/i.test(n))
  const opfText = opfPath && (await text(opfPath))
  if (!opfPath || !opfText) throw new ImportError('damaged')
  const opf = mustXml(opfText)

  const manifest = new Map<string, { path: string; type: string; props: string }>()
  for (const i of all(opf, 'item')) {
    manifest.set(attr(i, 'id') ?? '', {
      path: resolvePath(opfPath, attr(i, 'href') ?? ''),
      type: attr(i, 'media-type') ?? '',
      props: attr(i, 'properties') ?? ''
    })
  }
  const spineEl = all(opf, 'spine')[0]
  const spine = kids(spineEl, 'itemref')
    .map((r) => manifest.get(attr(r, 'idref') ?? ''))
    .filter((i): i is NonNullable<typeof i> => i !== undefined && /html|xml/.test(i.type || i.path))
  if (spine.length === 0) throw new ImportError('damaged')

  // --- Table of contents: chapter names and which are inside which ---
  const toc: TocEntry[] = []
  const add = (base: string, href: string, title: string, level: number): void => {
    const clean = title.replace(/\s+/g, ' ').trim()
    if (clean && href) toc.push({ path: resolvePath(base, href), id: decodeURIComponent(href.split('#')[1] ?? ''), title: clean, level })
  }
  const navItem = [...manifest.values()].find((i) => /\bnav\b/.test(i.props))
  const navText = navItem && (await text(navItem.path))
  if (navItem && navText) {
    const doc = parsePage(navText)
    const nav =
      all(doc, 'nav').find((n) => /\btoc\b/.test(n.getAttribute('epub:type') ?? attr(n, 'type') ?? '')) ?? all(doc, 'nav')[0]
    const walk = (ol: Element | null, level: number): void => {
      for (const li of kids(ol, 'li')) {
        const a = kid(li, 'a')
        if (a) add(navItem.path, attr(a, 'href') ?? '', a.textContent ?? '', level)
        // A part named without a link: its chapters keep their depth only if it is there.
        walk(kid(li, 'ol'), a ? level + 1 : level)
      }
    }
    walk(kid(nav, 'ol'), 1)
  }
  if (toc.length === 0) {
    const ncxItem = manifest.get(attr(spineEl, 'toc') ?? '') ?? [...manifest.values()].find((i) => /ncx/.test(i.type))
    const ncx = ncxItem && (await text(ncxItem.path))
    const xml = ncx ? parseXml(ncx) : null
    const walk = (el: Element | null, level: number): void => {
      for (const p of kids(el, 'navPoint')) {
        add(ncxItem!.path, attr(kid(p, 'content'), 'src') ?? '', kid(p, 'navLabel')?.textContent ?? '', level)
        walk(p, level + 1)
      }
    }
    if (xml) walk(all(xml, 'navMap')[0] ?? null, 1)
  }

  const inSpine = new Set(spine.map((i) => i.path))
  const entries = toc.filter((e) => inSpine.has(e.path))
  // A table with one entry says nothing about the chapters.
  const useful = new Set(entries.map((e) => `${e.path}#${e.id}`)).size > 1
  const deepest = useful ? Math.max(...entries.map((e) => e.level)) : 0

  const title = (all(opf, 'title')[0]?.textContent ?? '').replace(/\s+/g, ' ').trim()
  const images = new Map<string, Blob>()
  const wanted = new Set<string>()
  const notes = new Map<string, Block[]>()
  const sheets = new Map<string, string>()
  const blocks: Block[] = []
  let missing = 0

  for (const [index, item] of spine.entries()) {
    if (item === navItem) continue
    const data = await zip.read(item.path)
    if (!data) {
      missing++
      continue
    }
    const doc = parsePage(decodeHtml(data))
    const body = doc.querySelector('body') ?? all(doc, 'body')[0]
    if (!body) {
      missing++
      continue
    }

    const css: string[] = []
    for (const link of all(doc, 'link')) {
      if (!/stylesheet/i.test(attr(link, 'rel') ?? '')) continue
      const path = resolvePath(item.path, attr(link, 'href') ?? '')
      if (!sheets.has(path)) sheets.set(path, (await text(path)) ?? '')
      css.push(sheets.get(path) ?? '')
    }
    css.push(...all(doc, 'style').map((s) => s.textContent ?? ''))

    const anchors = new Map<string, { level: number; title: string }>()
    if (useful) for (const e of entries) if (e.path === item.path && !anchors.has(e.id)) anchors.set(e.id, e)

    const page = htmlBlocks(body, {
      css,
      anchors,
      // The contents name the chapters: other headings are inside them.
      levelShift: deepest,
      image: (src) => {
        if (/^data:/i.test(src)) {
          const blob = dataPicture(src)
          if (!blob) return null
          const key = `data${images.size}`
          images.set(key, blob)
          return key
        }
        const path = resolvePath(item.path, src)
        if (/^[a-z][\w+.-]*:/i.test(src) || !zip.has(path)) return null
        wanted.add(path)
        return path
      },
      notes,
      notePrefix: `${index}#`
    })
    const words = page.map(blockText).join('')
    // The cover and a title page made of a picture are not part of the text.
    if (index < 3 && !page.some((b) => b.type !== 'image' && b.type !== 'heading') && page.some((b) => b.type === 'image')) continue
    if (!words.trim() && !page.some((b) => b.type === 'image' || b.type === 'heading')) continue

    const clean = mergeTocTitles(page)
    // Without a useful table every page of the book is a chapter at least.
    if (!useful && spine.length > 2 && !clean.some((b) => b.type === 'heading') && blocks.length > 0) {
      blocks.push({ type: 'pageBreak' })
    }
    blocks.push(...clean)
  }

  for (const path of wanted) {
    const data = await zip.read(path)
    const blob = data && pictureBlob(data, path)
    if (blob) images.set(path, blob)
  }
  if (blocks.length === 0) throw new ImportError('empty')
  return { name, title, blocks, images, notes, missing }
}

/**
 * The page repeats the title the table of contents gave: as a heading, on two
 * lines, or as a plain paragraph. One of them stays.
 */
function mergeTocTitles(blocks: Block[]): Block[] {
  const out: Block[] = []
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]
    if (!b.attrs?.toc) {
      out.push(b)
      continue
    }
    let title = blockText(b)
    const own: string[] = []
    let next = i + 1
    while (next < blocks.length && next <= i + 3) {
      const n = blocks[next]
      if (n.attrs?.toc || (n.type !== 'heading' && n.type !== 'paragraph')) break
      const text = blockText(n).replace(/\s+/g, ' ').trim()
      const [a, c] = [plainTitle(title), plainTitle(text)]
      if (!c) {
        if (text) break
        next++
        continue
      }
      const joined = plainTitle([...own, text].join(''))
      const same = n.type === 'heading' ? a.includes(c) || c.includes(a) || joined === a : a === c || joined === a || (c.length > 5 && a.startsWith(joined))
      if (!same) break
      own.push(text)
      next++
    }
    const full = joinTitle(own)
    if (plainTitle(full).length >= plainTitle(title).length) title = full
    out.push({ type: 'heading', attrs: { level: b.attrs.level }, content: [{ type: 'text', text: title }] })
    i = next - 1
  }
  return out
}
