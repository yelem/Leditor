import { Node, mergeAttributes, type Editor } from '@tiptap/core'
import { NodeSelection, Plugin, PluginKey, type EditorState } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Decoration, DecorationSet, type EditorView, type NodeView } from '@tiptap/pm/view'
import {
  IMAGE_SCHEME,
  IMAGE_SRC_PATTERN,
  MAX_IMAGE_BYTES,
  type ImageMime,
  imageUrl,
  projectImageKey
} from '@shared/image-types'
import { tGlobal } from '@renderer/lib/i18n'
import { ipcErrorText } from '@renderer/lib/ipc-error'
import { contentEpoch } from '@renderer/lib/editor-reset'
import { scheduleRecount } from './pagination'

/**
 * Pictures in a chapter: a block of its own, centred, sized as a share of the
 * text column (or its own size, capped at the column, until resized).
 *
 * Every way in — the toolbar, paste, drag-and-drop of files, html with an
 * embedded picture — ends in the same place: the picture is converted to PNG
 * or JPEG if needed, stored in the project's images/ folder by main, and the
 * node keeps `images/<file>`. See @shared/image-types.
 */

export type PictureAlign = 'left' | 'center' | 'right'
const ALIGNS: PictureAlign[] = ['left', 'center', 'right']
const isAlign = (v: unknown): v is PictureAlign => ALIGNS.includes(v as PictureAlign)

/** The picture under a node selection, if that is what is selected. */
export function selectedPicture(state: EditorState): { pos: number; node: PMNode } | null {
  const sel = state.selection
  return sel instanceof NodeSelection && sel.node.type.name === 'image' ? { pos: sel.from, node: sel.node } : null
}

/** Align the selected picture; false when no picture is selected. */
export function alignSelectedPicture(editor: Editor, align: PictureAlign): boolean {
  const hit = selectedPicture(editor.state)
  if (!hit) return false
  const tr = editor.state.tr.setNodeMarkup(hit.pos, undefined, { ...hit.node.attrs, align })
  // Keep the picture selected: setNodeMarkup maps the node selection.
  editor.view.dispatch(tr)
  return true
}

/** Alignment icons of the picture panel (same drawings as the toolbar's). */
const ALIGN_ICONS: Record<PictureAlign, string> = {
  left: '<line x1="21" x2="3" y1="6" y2="6"/><line x1="15" x2="3" y1="12" y2="12"/><line x1="17" x2="3" y1="18" y2="18"/>',
  center: '<line x1="21" x2="3" y1="6" y2="6"/><line x1="17" x2="7" y1="12" y2="12"/><line x1="19" x2="5" y1="18" y2="18"/>',
  right: '<line x1="21" x2="3" y1="6" y2="6"/><line x1="21" x2="9" y1="12" y2="12"/><line x1="21" x2="7" y1="18" y2="18"/>'
}
const ALIGN_TITLES = { left: 'fmt.alignLeft', center: 'fmt.alignCenter', right: 'fmt.alignRight' } as const

/** Longest side a picture is stored at; larger ones are scaled down. */
const MAX_SIDE = 2560
/** Smallest width the resize handle allows, percent of the column. */
const MIN_WIDTH_PCT = 10

interface ImageContext {
  projectPath: string | null
  onError: (message: string) => void
  /** The chapter editor, for the command palette. */
  editor: Editor | null
}

const context: ImageContext = { projectPath: null, onError: () => undefined, editor: null }

/** Which project the pictures belong to, and where errors go. */
export function setImageContext(next: Partial<ImageContext>): void {
  Object.assign(context, next)
}

/** URL the page shows a stored src at (other srcs pass through unchanged). */
function displaySrc(src: string): string {
  if (!context.projectPath) return src
  return imageUrl(context.projectPath, src) ?? src
}

/**
 * The stored form of a src met in pasted html: the project's own pictures
 * map back to `images/<file>`; pictures carried as data, or from another
 * project, are kept for now and adopted (saved here) right after the paste.
 * Anything else — above all web addresses — is not taken.
 */
function storedSrc(src: string | null): string | null {
  if (!src) return null
  if (IMAGE_SRC_PATTERN.test(src)) return src
  if (src.startsWith(`${IMAGE_SCHEME}://`)) {
    try {
      const url = new URL(src)
      const file = url.pathname.replace(/^\//, '')
      const own = context.projectPath && url.hostname === projectImageKey(context.projectPath)
      return own && IMAGE_SRC_PATTERN.test(`images/${file}`) ? `images/${file}` : src
    } catch {
      return null
    }
  }
  if (/^data:image\/[a-z+.-]+;base64,/i.test(src)) return src
  return null
}

/** A data: URL as a Blob (fetch() of data: is closed by the page's CSP). */
function dataUrlBlob(src: string): Blob {
  const m = /^data:(image\/[a-z+.-]+);base64,(.*)$/is.exec(src)
  if (!m) throw new Error(tGlobal('main.errBadImage'))
  const bin = atob(m[2].replace(/\s+/g, ''))
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: m[1].toLowerCase() })
}

const needsAdoption = (src: unknown): src is string => typeof src === 'string' && !IMAGE_SRC_PATTERN.test(src)

/** Decode a picture and bring it to PNG or JPEG, at most MAX_SIDE wide or tall. */
export async function preparePicture(blob: Blob): Promise<Uint8Array> {
  if (blob.size > MAX_IMAGE_BYTES) throw new Error(tGlobal('main.errImageTooBig'))
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.src = url
    try {
      await img.decode()
    } catch {
      throw new Error(tGlobal('main.errBadImage'))
    }
    const w = img.naturalWidth
    const h = img.naturalHeight
    if (!w || !h) throw new Error(tGlobal('main.errBadImage'))
    const keep = (blob.type === 'image/png' || blob.type === 'image/jpeg') && Math.max(w, h) <= MAX_SIDE
    if (keep) return new Uint8Array(await blob.arrayBuffer())
    // Everything else is redrawn: other formats (WebP, GIF, BMP, SVG) become
    // PNG, oversized photos stay JPEG at a smaller size.
    const scale = Math.min(1, MAX_SIDE / Math.max(w, h))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(w * scale))
    canvas.height = Math.max(1, Math.round(h * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error(tGlobal('main.errBadImage'))
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const mime: ImageMime = blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/png'
    const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, 0.9))
    if (!out) throw new Error(tGlobal('main.errBadImage'))
    return new Uint8Array(await out.arrayBuffer())
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Store a picture in the project; returns the node attributes for it. */
async function storePicture(blob: Blob): Promise<Record<string, unknown>> {
  const projectPath = context.projectPath
  if (!projectPath) throw new Error(tGlobal('main.errUnknownProject'))
  const saved = await window.api.project.saveImage(projectPath, await preparePicture(blob))
  return { src: saved.src, naturalWidth: saved.width, naturalHeight: saved.height }
}

const report = (err: unknown): void =>
  context.onError(tGlobal('editor.imageFailed', { error: ipcErrorText(err) }))

const isPicture = (file: File): boolean => file.type.startsWith('image/')

/**
 * Put the caret on the line after a just-inserted picture, as Word does —
 * left selected, the picture would be replaced by whatever is typed or
 * pasted next. Where no text follows, an empty paragraph is added for it.
 * Returns the position for a following picture.
 */
function caretAfterPicture(editor: Editor): number {
  const { state } = editor
  const sel = state.selection
  const node = 'node' in sel ? (sel as { node: PMNode }).node : null
  if (node?.type.name !== 'image') return sel.to
  const after = sel.to
  const next = state.doc.resolve(after).nodeAfter
  if (next?.isTextblock) {
    editor.commands.setTextSelection(after + 1)
  } else {
    editor
      .chain()
      .insertContentAt(after, { type: 'paragraph' })
      .setTextSelection(after + 1)
      .run()
  }
  return after
}

/**
 * Insert picture files at a position (the selection when omitted), one block
 * each, in order. Files that fail are reported and skipped.
 */
export async function insertPictureFiles(
  editor: Editor,
  files: File[],
  pos?: number,
  epoch = contentEpoch(editor)
): Promise<void> {
  let at = pos
  for (const file of files.filter(isPicture)) {
    try {
      const attrs = await storePicture(file)
      if (editor.isDestroyed) return
      // Another chapter has been opened while the picture was being chosen or read.
      if (contentEpoch(editor) !== epoch) throw new Error(tGlobal('fmt.imageChapterLeft'))
      const chain = editor.chain().focus()
      if (at === undefined) chain.insertContent({ type: 'image', attrs })
      else chain.insertContentAt(at, { type: 'image', attrs })
      chain.run()
      at = caretAfterPicture(editor)
    } catch (err) {
      report(err)
    }
  }
}

/** Open the system file picker and insert what was chosen. */
export function pickPictures(editor: Editor): void {
  const epoch = contentEpoch(editor)
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/png,image/jpeg,image/gif,image/webp,image/bmp,image/svg+xml'
  input.multiple = true
  input.addEventListener('change', () => {
    const files = Array.from(input.files ?? [])
    if (files.length > 0) void insertPictureFiles(editor, files, undefined, epoch)
  })
  input.click()
}

/** "Scene break" from the command palette: into the open chapter. */
export function insertSceneBreak(): void {
  const editor = context.editor
  if (editor && !editor.isDestroyed && editor.isEditable) editor.chain().focus().setHorizontalRule().run()
}

/** "Insert picture" from the command palette: into the open chapter. */
export function pickPicturesForChapter(): boolean {
  const editor = context.editor
  if (!editor || editor.isDestroyed || !editor.isEditable) return false
  pickPictures(editor)
  return true
}

/**
 * Pictures that arrived as data or from another project (paste, html drop):
 * fetch each, store it here, point the node at the stored file. The swap is
 * left out of the undo history — it is part of the paste, not a new edit.
 */
function adoptPictures(view: EditorView, inFlight: Set<string>): void {
  view.state.doc.descendants((node) => {
    // Pictures are blocks: nothing to find inside a paragraph.
    if (node.isTextblock) return false
    if (node.type.name !== 'image' || !needsAdoption(node.attrs.src) || inFlight.has(node.attrs.src)) return
    const src = node.attrs.src
    inFlight.add(src)
    void (async () => {
      let attrs: Record<string, unknown> | null = null
      try {
        const blob = src.startsWith('data:') ? dataUrlBlob(src) : await (await fetch(src)).blob()
        attrs = await storePicture(blob)
      } catch (err) {
        report(err)
      }
      inFlight.delete(src)
      if (view.isDestroyed) return
      const tr = view.state.tr
      // Positions moved while the picture was being stored: find it again.
      const hits: Array<{ pos: number; node: PMNode }> = []
      tr.doc.descendants((n, pos) => {
        if (n.type.name === 'image' && n.attrs.src === src) hits.push({ pos, node: n })
      })
      // Back to front, so a deletion does not shift the positions still to do.
      for (const { pos, node: n } of hits.reverse()) {
        if (attrs) tr.setNodeMarkup(pos, undefined, { ...n.attrs, ...attrs })
        else tr.delete(pos, pos + n.nodeSize)
      }
      if (hits.length > 0) view.dispatch(tr.setMeta('addToHistory', false))
    })()
  })
}

class PictureView implements NodeView {
  dom: HTMLElement
  private img: HTMLImageElement
  private handle: HTMLElement
  private bar: HTMLElement

  constructor(
    private node: PMNode,
    private view: EditorView,
    private getPos: () => number | undefined
  ) {
    this.dom = document.createElement('div')
    this.dom.className = 'img-block'
    this.dom.contentEditable = 'false'
    this.img = document.createElement('img')
    this.img.draggable = false
    this.img.addEventListener('load', () => scheduleRecount(this.view))
    this.handle = document.createElement('span')
    this.handle.className = 'img-block__handle'
    this.handle.title = tGlobal('fmt.imageResize')
    this.handle.addEventListener('pointerdown', this.startResize)
    // Alignment panel, shown over a selected picture.
    this.bar = document.createElement('span')
    this.bar.className = 'img-block__bar'
    for (const align of ALIGNS) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'img-block__btn'
      b.dataset.align = align
      b.title = tGlobal(ALIGN_TITLES[align])
      b.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ALIGN_ICONS[align]}</svg>`
      // mousedown, not click: keep the picture selected and the editor focused.
      b.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
        const pos = this.getPos()
        if (pos === undefined) return
        const tr = this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, align })
        this.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)))
        this.view.focus()
      })
      this.bar.append(b)
    }
    const frame = document.createElement('span')
    frame.className = 'img-block__frame'
    // Dragging the picture moves the node (ProseMirror handles the drop).
    frame.draggable = true
    frame.append(this.img, this.handle, this.bar)
    this.dom.append(frame)
    this.render()
  }

  private render(): void {
    const { src, alt, width, naturalWidth, naturalHeight, align } = this.node.attrs
    const a: PictureAlign = isAlign(align) ? align : 'center'
    this.dom.dataset.align = a
    for (const b of this.bar.children) (b as HTMLElement).classList.toggle('is-active', (b as HTMLElement).dataset.align === a)
    const url = displaySrc(String(src ?? ''))
    if (this.img.getAttribute('src') !== url) this.img.src = url
    this.img.alt = String(alt ?? '')
    const frame = this.img.parentElement as HTMLElement
    // A set width is a share of the column; otherwise the picture's own
    // width at the zoom of the text (capped at the column by CSS).
    frame.style.width = width ? `${width}%` : naturalWidth ? `calc(${naturalWidth}px * var(--page-zoom, 1))` : ''
    frame.classList.toggle('is-auto', !width && !naturalWidth)
    // Known size: the box is reserved before the file loads (no jump, and
    // the page view measures the right height).
    this.img.style.aspectRatio = naturalWidth && naturalHeight ? `${naturalWidth} / ${naturalHeight}` : ''
  }

  private startResize = (e: PointerEvent): void => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const frame = this.img.parentElement as HTMLElement
    const column = this.dom.getBoundingClientRect().width
    const startWidth = frame.getBoundingClientRect().width
    const startX = e.clientX
    let pct = (startWidth / column) * 100
    this.handle.setPointerCapture(e.pointerId)
    this.dom.classList.add('is-resizing')
    const move = (ev: PointerEvent): void => {
      // A centred picture grows on both sides: its edge moves half as far as
      // its width. A left- or right-aligned one grows away from its side.
      const align = this.dom.dataset.align
      const dx = ev.clientX - startX
      const width = startWidth + (align === 'center' ? dx * 2 : align === 'right' ? -dx : dx)
      pct = Math.min(100, Math.max(MIN_WIDTH_PCT, (width / column) * 100))
      frame.style.width = `${pct}%`
    }
    const up = (): void => {
      this.handle.removeEventListener('pointermove', move)
      this.handle.removeEventListener('pointerup', up)
      this.handle.removeEventListener('pointercancel', up)
      this.dom.classList.remove('is-resizing')
      const pos = this.getPos()
      if (pos === undefined) return
      const width = Math.round(pct)
      if (width === this.node.attrs.width) return
      this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, width }))
    }
    this.handle.addEventListener('pointermove', move)
    this.handle.addEventListener('pointerup', up)
    this.handle.addEventListener('pointercancel', up)
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false
    this.node = node
    this.render()
    return true
  }

  stopEvent(e: Event): boolean {
    const target = e.target as globalThis.Node | null
    return target === this.handle || (target !== null && this.bar.contains(target))
  }

  ignoreMutation(): boolean {
    return true
  }

  destroy(): void {
    this.handle.removeEventListener('pointerdown', this.startResize)
  }
}

const pictureKey = new PluginKey('pictures')

export const ImageBlock = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    const num = (name: string) => ({
      default: null,
      parseHTML: (el: HTMLElement) => {
        const v = Number(el.getAttribute(name))
        return Number.isFinite(v) && v > 0 ? v : null
      },
      renderHTML: () => ({})
    })
    return {
      src: { default: null, parseHTML: (el: HTMLElement) => storedSrc(el.getAttribute('src')), renderHTML: () => ({}) },
      alt: { default: '', parseHTML: (el: HTMLElement) => el.getAttribute('alt') ?? '', renderHTML: () => ({}) },
      width: num('data-width'),
      naturalWidth: num('data-nw'),
      naturalHeight: num('data-nh'),
      align: {
        default: 'center',
        parseHTML: (el: HTMLElement) => {
          const v = el.getAttribute('data-align')
          return isAlign(v) ? v : 'center'
        },
        renderHTML: () => ({})
      }
    }
  },

  parseHTML() {
    return [{ tag: 'img[src]', getAttrs: (el) => (storedSrc((el as HTMLElement).getAttribute('src')) ? null : false) }]
  },

  renderHTML({ node, HTMLAttributes }) {
    const { src, alt, width, naturalWidth, naturalHeight, align } = node.attrs
    // Outside the editor (copy, the read-only combined view) alignment is
    // plain margins on a block picture.
    const margins = align === 'left' ? 'margin-left: 0; margin-right: auto' : align === 'right' ? 'margin-left: auto; margin-right: 0' : ''
    return [
      'img',
      mergeAttributes(HTMLAttributes, {
        src: displaySrc(String(src ?? '')),
        alt: alt || null,
        'data-width': width ?? null,
        'data-nw': naturalWidth ?? null,
        'data-nh': naturalHeight ?? null,
        'data-align': align && align !== 'center' ? align : null,
        style: [width ? `width: ${width}%` : '', margins].filter(Boolean).join('; ') || null
      })
    ]
  },

  addKeyboardShortcuts() {
    // The paragraph alignment keys also align a selected picture.
    const align = (a: PictureAlign) => () => alignSelectedPicture(this.editor, a)
    return {
      'Mod-Shift-l': align('left'),
      'Mod-Shift-e': align('center'),
      'Mod-Shift-r': align('right')
    }
  },

  addNodeView() {
    return ({ node, view, getPos }) => new PictureView(node, view, getPos)
  },

  addProseMirrorPlugins() {
    const editor = this.editor
    const inFlight = new Set<string>()
    return [
      new Plugin({
        key: pictureKey,
        props: {
          // A picture inside a text selection (a drag across it, Ctrl+A) is
          // shaded like the text around it; the browser does not do that for
          // a non-editable block.
          decorations(state) {
            const { selection, doc } = state
            if (selection.empty || selection instanceof NodeSelection) return null
            const decos: Decoration[] = []
            doc.nodesBetween(selection.from, selection.to, (node, pos) => {
              if (node.isTextblock) return false
              if (node.type.name === 'image' && pos >= selection.from && pos + node.nodeSize <= selection.to) {
                decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'is-in-selection' }))
              }
              return true
            })
            return decos.length ? DecorationSet.create(doc, decos) : null
          },
          // Picture files on the clipboard (a screenshot, "Copy image" in a
          // browser). Text copied from Word can carry a picture of itself as
          // well — when there is text, the text wins.
          handlePaste(_view, event) {
            const data = event.clipboardData
            const files = Array.from(data?.files ?? []).filter(isPicture)
            if (files.length === 0 || (data?.getData('text/plain') ?? '').trim()) return false
            event.preventDefault()
            void insertPictureFiles(editor, files)
            return true
          },
          // Picture files dragged in from the desktop or a file manager.
          handleDrop(view, event, _slice, moved) {
            if (moved) return false
            const files = Array.from(event.dataTransfer?.files ?? []).filter(isPicture)
            if (files.length === 0) return false
            event.preventDefault()
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY })
            void insertPictureFiles(editor, files, at?.pos)
            return true
          }
        },
        view(view) {
          adoptPictures(view, inFlight)
          return {
            update(v, prev) {
              if (v.state.doc !== prev.doc) adoptPictures(v, inFlight)
            }
          }
        }
      })
    ]
  }
})
