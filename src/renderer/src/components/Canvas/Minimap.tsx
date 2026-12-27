import { memo, useMemo } from 'react'
import type { CanvasItem } from '@shared/canvas-types'
import { type LinkShapes, type Rect, itemBounds, union } from '@shared/canvas-geometry'
import { useT } from '@renderer/lib/i18n'
import { inkColor, inkOn } from './ink'

const W = 168
const H = 112

const Boxes = memo(function Boxes({ items, links }: { items: CanvasItem[]; links: LinkShapes }): JSX.Element {
  return (
    <>
      {items.map((i) => {
        if (i.type === 'link') return null
        const b = itemBounds(i, links)
        const fill = i.type === 'note' && i.fill ? i.fill : 'color' in i && i.type !== 'text' ? i.color : 'gray'
        return (
          <rect
            key={i.id}
            x={b.x}
            y={b.y}
            width={Math.max(1, b.w)}
            height={Math.max(1, b.h)}
            fill={inkColor(fill)}
            opacity={i.type !== 'frame' ? 0.55 : inkOn(i.color) ? 0.3 : 0.15}
          />
        )
      })}
    </>
  )
})

interface MinimapProps {
  items: CanvasItem[]
  links: LinkShapes
  /** The part of the canvas on screen. */
  seen: Rect
  onGo: (center: { x: number; y: number }) => void
}

/** The whole canvas in a corner; a press or a drag moves the view there. */
export function Minimap({ items, links, seen, onGo }: MinimapProps): JSX.Element {
  const t = useT()
  const content = useMemo(() => union(items.map((i) => itemBounds(i, links)).filter((b) => b.w || b.h)), [items, links])
  const all = union([seen, ...(content ? [content] : [])]) as Rect
  const pad = Math.max(all.w, all.h) * 0.04
  const box = { x: all.x - pad, y: all.y - pad, w: all.w + pad * 2, h: all.h + pad * 2 }
  const scale = Math.min(W / box.w, H / box.h)
  // The drawing is centred in the frame (preserveAspectRatio).
  const go = (e: React.PointerEvent<SVGSVGElement>): void => {
    const r = e.currentTarget.getBoundingClientRect()
    onGo({
      x: box.x + (e.clientX - r.left - (W - box.w * scale) / 2) / scale,
      y: box.y + (e.clientY - r.top - (H - box.h * scale) / 2) / scale
    })
  }
  return (
    <svg
      className="canvas__minimap"
      width={W}
      height={H}
      viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
      role="img"
      aria-label={t('canvas.minimap')}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        go(e)
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) go(e)
      }}
    >
      <Boxes items={items} links={links} />
      <rect className="canvas__minimap-view" x={seen.x} y={seen.y} width={seen.w} height={seen.h} />
    </svg>
  )
}
