import { useEffect, useRef, useState } from 'react'
import './text-map.css'

/** The blocks that hold the text; lists, quotes and tables are seen through them. */
const BLOCKS = ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'img', 'hr'].map((s) => `.editor__prose ${s}`)
const SELECTOR = ['.editor__doc-title', ...BLOCKS].join(',')
/** Free space at the sides of the map. */
const PAD = 10
/** The text is never drawn larger than this share of its size. */
const MAX_SCALE = 0.16
/** The smallest height of the frame, so that it can still be caught. */
const MIN_FRAME = 24

type Kind = 'title' | 'heading' | 'text' | 'image' | 'rule'

interface Block {
  el: HTMLElement
  kind: Kind
  /** In the coordinates of the scrolled content. */
  top: number
  bottom: number
  /** Words of the block as bars: x, y, width, height one after another. Measured when first drawn. */
  bars?: number[]
}

interface Measured {
  blocks: Block[]
  titles: Block[]
  /** Left edge of the text column. */
  left: number
  scale: number
}

/** What of the map is seen and where the frame is, for a scroll position. */
interface View {
  /** Height of the whole map; it may be larger than the place it has. */
  full: number
  offset: number
  frameTop: number
  frameHeight: number
  /** How far the frame can travel. */
  travel: number
}

function kindOf(el: HTMLElement): Kind {
  if (el.classList.contains('editor__doc-title')) return 'title'
  if (el.tagName === 'IMG') return 'image'
  if (el.tagName === 'HR') return 'rule'
  return /^H\d$/.test(el.tagName) ? 'heading' : 'text'
}

/** The words of a block, line by line, as they lie on the page. */
function wordBars(el: HTMLElement, dx: number, dy: number): number[] {
  const out: number[] = []
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue ?? ''
    if (!text.trim()) continue
    range.selectNodeContents(node)
    const lines = range.getClientRects()
    let width = 0
    for (const r of lines) width += r.width
    if (width === 0) continue
    // Letters are taken as equally wide: at this size the difference is not seen.
    const char = width / text.length
    let line = 0
    let lineStart = 0
    for (const word of text.matchAll(/\S+/g)) {
      let from = word.index * char
      const to = from + word[0].length * char
      while (from < to - 0.01 && line < lines.length) {
        const r = lines[line]
        const lineEnd = lineStart + r.width
        if (from < lineEnd) {
          const till = Math.min(to, lineEnd)
          out.push(r.left + from - lineStart + dx, r.top + r.height * 0.28 + dy, till - from, r.height * 0.46)
          from = till
        }
        if (from >= lineEnd - 0.01) {
          lineStart = lineEnd
          line++
        }
      }
    }
  }
  return out
}

interface TextMapProps {
  scrollRef: React.RefObject<HTMLDivElement>
  /** Changes when other text is shown. */
  content: unknown
  /** Found words, in the order of the text. */
  marks: Range[]
  /** The found word one is at. */
  current: Range | null
}

/**
 * The whole text in miniature beside it, as in code editors: shows where one
 * is and takes to any place by a press or a drag. Only the part of the map
 * that is seen is drawn, so that a whole novel costs no more than a chapter.
 */
export function TextMap({ scrollRef, content, marks, current }: TextMapProps): JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const marksRef = useRef(marks)
  marksRef.current = marks
  const currentRef = useRef(current)
  currentRef.current = current
  const redrawRef = useRef<() => void>(() => undefined)
  /** The chapter under the pointer. */
  const [tip, setTip] = useState<{ title: string; y: number } | null>(null)

  useEffect(() => {
    const scroll = scrollRef.current
    const host = hostRef.current
    const canvas = canvasRef.current
    const frame = frameRef.current
    const page = scroll?.querySelector<HTMLElement>('.combined__page')
    if (!scroll || !host || !canvas || !frame || !page) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let measured: Measured | null = null
    /** Found words on the page: x, y, width, height. */
    let found: { of: Range[]; bars: number[] } | null = null
    let raf = 0

    const measure = (): Measured => {
      const area = scroll.getBoundingClientRect()
      const dy = scroll.scrollTop - area.top
      const blocks = [...page.querySelectorAll<HTMLElement>(SELECTOR)].map((el): Block => {
        const r = el.getBoundingClientRect()
        return { el, kind: kindOf(el), top: r.top + dy, bottom: r.bottom + dy }
      })
      const text = page.querySelector('.editor__prose')?.getBoundingClientRect()
      const scale = Math.min(MAX_SCALE, (host.clientWidth - 2 * PAD) / (text?.width || 1))
      return { blocks, titles: blocks.filter((b) => b.kind === 'title'), left: text?.left ?? 0, scale }
    }

    const view = (scale: number): View => {
      const height = host.clientHeight
      const full = scroll.scrollHeight * scale
      const max = scroll.scrollHeight - scroll.clientHeight
      const share = max > 0 ? scroll.scrollTop / max : 0
      const frameHeight = Math.min(height, Math.max(MIN_FRAME, scroll.clientHeight * scale))
      const travel = Math.max(0, Math.min(height, full) - frameHeight)
      return { full, offset: Math.max(0, full - height) * share, frameTop: travel * share, frameHeight, travel }
    }

    const draw = (): void => {
      raf = 0
      measured ??= measure()
      const { blocks, left, scale } = measured
      const v = view(scale)
      const width = host.clientWidth
      const height = host.clientHeight
      const dpr = window.devicePixelRatio || 1
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr)
        canvas.height = Math.round(height * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)

      frame.style.transform = `translateY(${v.frameTop}px)`
      frame.style.height = `${v.frameHeight}px`
      frame.hidden = scroll.scrollHeight <= scroll.clientHeight + 1

      const css = getComputedStyle(host)
      const accent = css.getPropertyValue('--accent')
      // While something is found, its colour is for the found words alone.
      const color: Record<Kind, string> = {
        title: currentRef.current ? css.getPropertyValue('--text') : accent,
        heading: css.getPropertyValue('--text'),
        text: css.getPropertyValue('--text-muted'),
        image: css.getPropertyValue('--border-strong'),
        rule: css.getPropertyValue('--border-strong')
      }
      const from = v.offset / scale
      const to = (v.offset + height) / scale
      // The first block that reaches into the part that is seen.
      let lo = 0
      let hi = blocks.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (blocks[mid].bottom < from) lo = mid + 1
        else hi = mid
      }
      const area = scroll.getBoundingClientRect()
      const dy = scroll.scrollTop - area.top
      for (let i = lo; i < blocks.length && blocks[i].top <= to; i++) {
        const b = blocks[i]
        if (!b.bars) {
          if (b.kind === 'image' || b.kind === 'rule') {
            const r = b.el.getBoundingClientRect()
            b.bars = [r.left - left, b.top, r.width, Math.max(1 / scale, b.bottom - b.top)]
          } else b.bars = wordBars(b.el, -left, dy)
        }
        ctx.fillStyle = color[b.kind]
        ctx.globalAlpha = b.kind === 'text' ? 0.6 : 1
        // The chapter's name has to be found at a glance.
        const least = b.kind === 'title' ? 3 : 1
        for (let k = 0; k < b.bars.length; k += 4) {
          ctx.fillRect(
            PAD + b.bars[k] * scale,
            b.bars[k + 1] * scale - v.offset,
            b.bars[k + 2] * scale,
            Math.max(least, b.bars[k + 3] * scale)
          )
        }
      }
      ctx.globalAlpha = 1
      if (found?.of !== marksRef.current) {
        const bars: number[] = []
        for (const range of marksRef.current) {
          const r = range.getBoundingClientRect()
          bars.push(r.left - left, r.top + dy, r.width, r.height)
        }
        found = { of: marksRef.current, bars }
      }
      for (let k = 0; k < found.bars.length; k += 4) {
        const y = found.bars[k + 1] * scale - v.offset
        if (y < -4 || y > height) continue
        // The line is seen from afar, the word itself is in it.
        ctx.fillStyle = accent
        ctx.globalAlpha = 0.22
        ctx.fillRect(0, y, width, 3)
        ctx.globalAlpha = 1
        ctx.fillRect(PAD + found.bars[k] * scale, y, Math.max(4, found.bars[k + 2] * scale), 3)
      }
      // The one we are at: a solid line, over the others.
      if (currentRef.current) {
        const y = (currentRef.current.getBoundingClientRect().top + dy) * scale - v.offset
        ctx.fillStyle = accent
        ctx.fillRect(0, y - 1, width, 5)
      }
    }
    const redraw = (): void => {
      if (!raf) raf = requestAnimationFrame(draw)
    }

    const resized = new ResizeObserver(() => {
      measured = null
      found = null
      redraw()
    })
    resized.observe(page, { box: 'border-box' })
    resized.observe(host)
    scroll.addEventListener('scroll', redraw, { passive: true })
    const themed = new MutationObserver(redraw)
    themed.observe(document.documentElement, { attributes: true })
    redraw()
    redrawRef.current = redraw

    // A press takes to the place, and the frame can be pulled from there.
    let grab: number | null = null
    const at = (e: PointerEvent): number => e.clientY - host.getBoundingClientRect().top
    const onDown = (e: PointerEvent): void => {
      if (e.button !== 0 || !measured) return
      e.preventDefault()
      const y = at(e)
      let v = view(measured.scale)
      if (y < v.frameTop || y > v.frameTop + v.frameHeight) {
        scroll.scrollTop = (y + v.offset) / measured.scale - scroll.clientHeight / 2
        v = view(measured.scale)
      }
      grab = y - v.frameTop
      host.setPointerCapture(e.pointerId)
      host.classList.add('is-held')
      setTip(null)
    }
    const onMove = (e: PointerEvent): void => {
      if (!measured) return
      const y = at(e)
      const v = view(measured.scale)
      if (grab !== null) {
        if (v.travel > 0) {
          scroll.scrollTop = ((y - grab) / v.travel) * (scroll.scrollHeight - scroll.clientHeight)
        }
        return
      }
      const place = (y + v.offset) / measured.scale
      let title: string | null = null
      if (y <= v.full) {
        for (const b of measured.titles) {
          if (title !== null && b.top > place) break
          title = b.el.textContent
        }
      }
      setTip(title ? { title, y: Math.min(Math.max(y, 16), host.clientHeight - 16) } : null)
    }
    const onUp = (): void => {
      grab = null
      host.classList.remove('is-held')
    }
    const onLeave = (): void => setTip(null)
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      if (!e.ctrlKey) scroll.scrollTop += e.deltaY
    }
    host.addEventListener('pointerdown', onDown)
    host.addEventListener('pointermove', onMove)
    host.addEventListener('pointerup', onUp)
    host.addEventListener('pointercancel', onUp)
    host.addEventListener('pointerleave', onLeave)
    host.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      cancelAnimationFrame(raf)
      resized.disconnect()
      themed.disconnect()
      scroll.removeEventListener('scroll', redraw)
      host.removeEventListener('pointerdown', onDown)
      host.removeEventListener('pointermove', onMove)
      host.removeEventListener('pointerup', onUp)
      host.removeEventListener('pointercancel', onUp)
      host.removeEventListener('pointerleave', onLeave)
      host.removeEventListener('wheel', onWheel)
    }
  }, [scrollRef, content])

  useEffect(() => redrawRef.current(), [marks, current])

  return (
    // The keyboard scrolls the text itself: nothing here for a screen reader.
    <div className="text-map" ref={hostRef} aria-hidden="true">
      <canvas ref={canvasRef} className="text-map__canvas" />
      <div ref={frameRef} className="text-map__frame" />
      {tip && (
        <div className="text-map__tip" style={{ top: tip.y }}>
          {tip.title}
        </div>
      )}
    </div>
  )
}
