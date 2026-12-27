import { memo, type CSSProperties } from 'react'
import type { Editor } from '@tiptap/react'
import type { CanvasItem, LinkItem, RichDoc, ShapeItem } from '@shared/canvas-types'
import { type LinkShape, type Point, arrowHead, shortLabel } from '@shared/canvas-geometry'
import type { CardKindSettings, StoryCard } from '@shared/card-types'
import { imageUrl } from '@shared/image-types'
import { useT } from '@renderer/lib/i18n'
import { Icon } from '@renderer/components/common/Icon'
import { KIND_ICONS, fieldLabel } from '@renderer/components/Cards/card-labels'
import { fillColor, inkColor, strokePath, tint } from './ink'
import { RichBox } from './RichText'

export interface ItemEvents {
  onHeight: (id: string, height: number) => void
  onText: (id: string, doc: RichDoc) => void
  onEditor: (editor: Editor | null) => void
  onDone: () => void
}

interface ItemViewProps {
  item: CanvasItem
  projectPath: string
  link: LinkShape | undefined
  /** The card shown; null — it was deleted. */
  card: StoryCard | null
  kind: CardKindSettings | null
  /** The chapter shown; null — it is gone from the tree. */
  chapter: { title: string; synopsis: string } | null
  editing: boolean
  events: ItemEvents
}

function shapePath({ shape, w, h }: ShapeItem): string {
  switch (shape) {
    case 'ellipse':
      return `M0,${h / 2}a${w / 2},${h / 2} 0 1 0 ${w},0a${w / 2},${h / 2} 0 1 0 ${-w},0Z`
    case 'diamond':
      return `M${w / 2},0L${w},${h / 2}L${w / 2},${h}L0,${h / 2}Z`
    case 'triangle':
      return `M${w / 2},0L${w},${h}L0,${h}Z`
    case 'round': {
      const r = Math.min(20, w / 2, h / 2)
      return `M${r},0H${w - r}a${r},${r} 0 0 1 ${r},${r}V${h - r}a${r},${r} 0 0 1 ${-r},${r}H${r}a${r},${r} 0 0 1 ${-r},${-r}V${r}a${r},${r} 0 0 1 ${r},${-r}Z`
    }
    default:
      return `M0,0H${w}V${h}H0Z`
  }
}

export const dashOf = (item: { dash: boolean; size: number }): string | undefined =>
  item.dash ? `${item.size * 3} ${item.size * 2.5}` : undefined

export function LinkView({ item, shape }: { item: LinkItem; shape: LinkShape }): JSX.Element {
  const color = inkColor(item.color)
  const heads: string[] = []
  if (item.arrows !== 'none') heads.push(arrowHead(shape.end, shape.endAngle, item.size))
  if (item.arrows === 'both') heads.push(arrowHead(shape.start, shape.startAngle, item.size))
  return (
    <svg className="cv-svg" aria-hidden="true">
      <g fill="none" stroke={color} strokeWidth={item.size} strokeLinecap="round" strokeLinejoin="round">
        <path d={shape.path} strokeDasharray={dashOf(item)} />
        {heads.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  )
}

/** What an arrow says; all of a long list is in its tooltip and when it is edited. */
function LinkLabel({ item, at }: { item: LinkItem; at: Point }): JSX.Element {
  const { text, more } = shortLabel(item.label)
  return (
    <div
      className="cv-link-label"
      title={more > 0 ? item.label : undefined}
      // Gray is the color of an arrow nobody has painted.
      style={{ left: at.x, top: at.y, borderColor: item.color === 'gray' ? undefined : inkColor(item.color) }}
    >
      <span className="cv-link-label__text">
        {text}
        {more > 0 && <span className="cv-link-label__more"> +{more}</span>}
      </span>
    </div>
  )
}

/**
 * One item of the canvas. Clicks are the stage's business (see Canvas).
 * `ink`: what the color "ink" is here, when the item is on a white frame.
 */
export const ItemView = memo(function ItemView({ ink, ...props }: ItemViewProps & { ink?: string }): JSX.Element {
  if (!ink) return <ItemBody {...props} />
  return (
    <div style={{ display: 'contents', '--cv-ink': ink } as CSSProperties}>
      <ItemBody {...props} />
    </div>
  )
})

function ItemBody(props: ItemViewProps): JSX.Element | null {
  const { item, projectPath, link, card, kind, chapter, editing, events } = props
  const t = useT()
  const place = { left: item.x, top: item.y, width: item.w, height: item.h }
  const rich = (it: Extract<CanvasItem, { doc: RichDoc }>): JSX.Element => (
    <RichBox
      item={it}
      editing={editing}
      onHeight={events.onHeight}
      onChange={(doc) => events.onText(it.id, doc)}
      onEditor={events.onEditor}
      onDone={events.onDone}
    />
  )

  switch (item.type) {
    case 'stroke':
      return (
        <svg className="cv-svg" style={{ left: item.x, top: item.y }} data-item={item.id} aria-hidden="true">
          <path d={strokePath(item)} fill={inkColor(item.color)} opacity={item.opacity} />
        </svg>
      )
    case 'link':
      if (!link) return null
      return (
        <div data-item={item.id}>
          <LinkView item={item} shape={link} />
          {item.label && !editing && (
            <LinkLabel item={item} at={link.middle} />
          )}
        </div>
      )
    case 'shape':
      return (
        <div className="cv-item cv-shape" style={place} data-item={item.id}>
          <svg className="cv-svg" aria-hidden="true">
            <path
              d={shapePath(item)}
              fill={item.fill ? fillColor(item.fill) : 'none'}
              stroke={item.size > 0 ? inkColor(item.stroke) : 'none'}
              strokeWidth={item.size}
              strokeDasharray={dashOf(item)}
              strokeLinejoin="round"
              opacity={item.opacity}
            />
          </svg>
          {rich(item)}
        </div>
      )
    case 'text':
      return (
        <div className="cv-item cv-text" style={{ ...place, height: undefined }} data-item={item.id}>
          {rich(item)}
        </div>
      )
    case 'note':
      return (
        <div className="cv-item cv-note" style={{ ...place, background: fillColor(item.fill, 34) }} data-item={item.id}>
          {rich(item)}
        </div>
      )
    case 'image':
      return (
        <img
          className="cv-item cv-image"
          style={place}
          src={imageUrl(projectPath, item.src) ?? undefined}
          alt=""
          draggable={false}
          data-item={item.id}
        />
      )
    case 'frame':
      return (
        <div
          className="cv-item cv-frame"
          style={{ ...place, borderColor: inkColor(item.color), background: fillColor(item.color, 6) }}
          data-item={item.id}
        >
          {!editing && (
            <span className="cv-frame__title" style={{ color: inkColor(item.color) }}>
              {item.title || t('canvas.frame')}
            </span>
          )}
        </div>
      )
    case 'chapter':
      return (
        <div className={`cv-item cv-card${chapter ? '' : ' is-missing'}`} style={place} data-item={item.id}>
          <div className="cv-card__head">
            <Icon name="file" size={14} />
            <span className="cv-card__name">{chapter?.title ?? t('canvas.chapterGone')}</span>
          </div>
          {chapter?.synopsis && <div className="cv-card__text">{chapter.synopsis}</div>}
        </div>
      )
    case 'card': {
      if (!card || !kind) {
        return (
          <div className="cv-item cv-card is-missing" style={place} data-item={item.id}>
            <div className="cv-card__head">
              <span className="cv-card__name">{t('canvas.cardGone')}</span>
            </div>
          </div>
        )
      }
      const color = inkColor(kind.color)
      const src = card.image ? imageUrl(projectPath, card.image) : null
      const texts = kind.fields.filter((f) => card.fields[f.id]?.trim())
      return (
        <div className="cv-item cv-card cv-card--story" style={{ ...place, borderTopColor: color }} data-item={item.id}>
          <div className="cv-card__head">
            {src ? (
              <img className="cv-card__face" src={src} alt="" draggable={false} />
            ) : (
              <span className="cv-card__badge" style={{ color, background: tint(kind.color, 18) }}>
                <Icon name={KIND_ICONS[card.kind]} size={16} />
              </span>
            )}
            <span className="cv-card__title">
              <span className="cv-card__name">{card.name || t('card.unnamed')}</span>
              <span className="cv-card__kind">{t(`card.kind.${card.kind}`)}</span>
            </span>
          </div>
          {texts.map((f) => (
            <div key={f.id} className="cv-card__text">
              <b>{fieldLabel(t, f)}:</b> {card.fields[f.id]}
            </div>
          ))}
        </div>
      )
    }
  }
}
