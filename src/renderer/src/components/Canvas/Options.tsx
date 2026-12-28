import { useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/react'
import {
  type CanvasColor,
  type CanvasItem,
  type RichDoc,
  type ShapeKind,
  CANVAS_PALETTE
} from '@shared/canvas-types'
import type { ProseMirrorNode } from '@shared/project-types'
import type { AlignTo } from '@shared/canvas-geometry'
import type { LayAs } from '@shared/canvas-layout'
import type { TranslationKey } from '@shared/i18n'
import { useT } from '@renderer/lib/i18n'
import { FontSelect } from '@renderer/components/common/FontSelect'
import { Icon, type IconName } from '@renderer/components/common/Icon'
import { NumberField } from '@renderer/components/common/NumberField'
import { ColorPicker } from './ColorPicker'
import { parseHex, recentColors, rememberColor } from './color'
import { inkColor } from './ink'
import { type Tool, type ToolSettings, type ChangeTools, DEFAULT_TOOLS, isBrush } from './tools'

/** What can be set on an item or a tool; absent — it has no such property. */
export interface Look {
  color?: CanvasColor
  fill?: CanvasColor | null
  /** A note always has a background. */
  fillRequired?: boolean
  size?: number
  maxSize?: number
  opacity?: number
  smooth?: number
  dash?: boolean
  shape?: ShapeKind
  arrows?: 'none' | 'end' | 'both'
  curve?: 'curve' | 'straight'
  textColor?: CanvasColor
  fontFamily?: string
  fontSize?: number
  align?: 'left' | 'center' | 'right'
}

export function lookOfItem(i: CanvasItem): Look {
  switch (i.type) {
    case 'stroke':
      return { color: i.color, size: i.size, maxSize: 80, opacity: i.opacity }
    case 'shape':
      return {
        color: i.stroke,
        fill: i.fill,
        size: i.size,
        maxSize: 20,
        dash: i.dash,
        shape: i.shape,
        opacity: i.opacity,
        textColor: i.color,
        fontFamily: i.fontFamily,
        fontSize: i.fontSize,
        align: i.align
      }
    case 'text':
    case 'note':
      return {
        ...(i.type === 'note' ? { fill: i.fill, fillRequired: true } : {}),
        textColor: i.color,
        fontFamily: i.fontFamily,
        fontSize: i.fontSize,
        align: i.align
      }
    case 'link':
      return { color: i.color, size: i.size, maxSize: 20, dash: i.dash, arrows: i.arrows, curve: i.curve }
    case 'frame':
      return { color: i.color }
    default:
      return {}
  }
}

/** An item with the properties it has out of `patch`. */
export function withLook(i: CanvasItem, patch: Look): CanvasItem {
  const own = lookOfItem(i)
  const p = Object.fromEntries(Object.entries(patch).filter(([k]) => k in own)) as Look
  if (Object.keys(p).length === 0) return i
  const { color, textColor, ...rest } = p
  if (rest.fill === null && i.type === 'note') delete rest.fill
  const out = { ...i, ...rest } as CanvasItem
  if (out.type === 'shape') {
    if (color) out.stroke = color
    if (textColor) out.color = textColor
  } else if (out.type === 'text' || out.type === 'note') {
    if (textColor) out.color = textColor
  } else if (color && 'color' in out) out.color = color
  return out
}

function lookOfTool(tool: Tool, s: ToolSettings): Look {
  if (isBrush(tool)) return { ...s[tool], maxSize: 80 }
  if (tool === 'eraser') return { size: s.eraser.size, maxSize: 120 }
  if (tool === 'shape') return { color: s.shape.stroke, fill: s.shape.fill, size: s.shape.size, maxSize: 20, dash: s.shape.dash, shape: s.shape.shape }
  if (tool === 'text') return { textColor: s.text.color, fontFamily: s.text.fontFamily, fontSize: s.text.fontSize, align: s.text.align }
  if (tool === 'note') return { fill: s.note.fill, fillRequired: true }
  if (tool === 'link') return { ...s.link, maxSize: 20 }
  return {}
}

function changeTool(tool: Tool, change: ChangeTools, p: Look): void {
  const { color, textColor, fill, size, opacity, smooth, dash, shape, arrows, curve, fontFamily, fontSize, align } = p
  const defined = <T extends object>(o: T): Partial<T> =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>
  if (isBrush(tool)) change(tool, defined({ color, size, opacity, smooth }))
  else if (tool === 'eraser') change('eraser', defined({ size }))
  else if (tool === 'shape') change('shape', defined({ stroke: color, fill, size, dash, shape }))
  else if (tool === 'text') change('text', defined({ color: textColor, fontFamily, fontSize, align }))
  else if (tool === 'note' && fill) change('note', { fill })
  else if (tool === 'link') change('link', defined({ color, size, dash, arrows, curve }))
}

/** Close a popover on a press outside it, or Escape. */
export function useDismiss(open: boolean, close: () => void): React.RefObject<HTMLDivElement> {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(close)
  closeRef.current = close
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent): void => {
      if (!ref.current?.contains(e.target as Node)) closeRef.current()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      closeRef.current()
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])
  return ref
}

const keepFocus = (e: React.MouseEvent): void => {
  // A click on a property leaves the text being typed (or the stage) focused.
  if (!(e.target as Element).closest('input, select')) e.preventDefault()
}

/** What a palette color is in this theme, as a code. */
function shownHex(color: CanvasColor | null, near: Element | null): string {
  if (color?.startsWith('#')) return color
  const css = getComputedStyle(near ?? document.body).getPropertyValue(`--cv-${color ?? 'gray'}`)
  return parseHex(css) ?? '#888888'
}

export function ColorButton({
  value,
  title,
  onChange,
  onEnd,
  allowNone = false,
  opacity = 1
}: {
  value: CanvasColor | null
  title: string
  onChange: (color: CanvasColor | null) => void
  /** The picking is over (a color being picked is reported at every move). */
  onEnd?: () => void
  allowNone?: boolean
  /** The button shows the color as it comes out on the sheet. */
  opacity?: number
}): JSX.Element {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [custom, setCustom] = useState(false)
  const [recent, setRecent] = useState(recentColors)
  const close = (): void => {
    if (custom && value?.startsWith('#')) rememberColor(value)
    setOpen(false)
    onEnd?.()
  }
  const ref = useDismiss(open, close)
  const swatch = (c: CanvasColor, name: string): JSX.Element => (
    <button
      key={c}
      type="button"
      className={`cv-color${value === c ? ' is-active' : ''}`}
      title={name}
      aria-label={name}
      aria-pressed={value === c}
      onClick={() => {
        onChange(c)
        close()
      }}
    >
      <span className="cv-swatch" style={{ background: inkColor(c) }} />
    </button>
  )
  return (
    <div className="cv-opt" ref={ref}>
      <button
        type="button"
        className={`cv-btn${open ? ' is-active' : ''}`}
        title={title}
        aria-label={title}
        aria-expanded={open}
        onClick={() => {
          if (open) return close()
          setRecent(recentColors())
          // Its place in the field is of use only for a color of one's own.
          setCustom(value?.startsWith('#') ?? false)
          setOpen(true)
        }}
      >
        <span
          className={`cv-swatch${value === null ? ' is-none' : ''}`}
          style={value ? { background: `color-mix(in srgb, ${inkColor(value)} ${Math.round(opacity * 100)}%, var(--editor-bg))` } : undefined}
        />
      </button>
      {open && (
        <div className="cv-pop cv-colors" role="group" aria-label={title}>
          <div className="cv-colors__grid">{CANVAS_PALETTE.map((c) => swatch(c, t(`canvas.color.${c}`)))}</div>
          {recent.length > 0 && (
            <div className="cv-colors__grid cv-colors__recent" role="group" aria-label={t('canvas.recentColors')}>
              {recent.map((c) => swatch(c, c.toUpperCase()))}
            </div>
          )}
          {allowNone && (
            <button
              type="button"
              className={`cv-colors__row${value === null ? ' is-active' : ''}`}
              onClick={() => {
                onChange(null)
                close()
              }}
            >
              <span className="cv-swatch is-none" />
              <span>{t('canvas.noFill')}</span>
            </button>
          )}
          <button type="button" className="cv-colors__row" aria-expanded={custom} onClick={() => setCustom(!custom)}>
            <span className="cv-swatch cv-swatch--any" />
            <span>{t('canvas.customColor')}</span>
            <Icon name={custom ? 'chevronDown' : 'chevronRight'} size={12} />
          </button>
          {custom && (
            <ColorPicker value={shownHex(value, ref.current)} onChange={(c) => onChange(c as CanvasColor)} onEnd={() => onEnd?.()} />
          )}
        </div>
      )}
    </div>
  )
}

const LINE_ICON = (
  <svg width="15" height="15" viewBox="0 0 15 15" stroke="currentColor" aria-hidden="true">
    <path d="M1 2.5h13" strokeWidth="1" />
    <path d="M1 6.5h13" strokeWidth="2" />
    <path d="M1 11.5h13" strokeWidth="3.5" />
  </svg>
)

/** A menu that would run out of the canvas is moved back into it. */
export function keepInside(el: HTMLElement | null): void {
  const area = el?.closest('.panel--center')?.getBoundingClientRect()
  if (!el || !area) return
  const box = el.getBoundingClientRect()
  const over = box.right + 8 - area.right
  if (over > 0) el.style.translate = `${-Math.min(over, box.left - area.left - 8)}px`
}

/** A button of the bar with more properties under it. */
function Popover({
  title,
  icon,
  children
}: {
  title: string
  icon: JSX.Element
  children: React.ReactNode | ((close: () => void) => React.ReactNode)
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const ref = useDismiss(open, () => setOpen(false))
  return (
    <div className="cv-opt" ref={ref}>
      <button
        type="button"
        className={`cv-btn cv-btn--drop${open ? ' is-active' : ''}`}
        title={title}
        aria-label={title}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {icon}
        <Icon name="chevronDown" size={12} />
      </button>
      {open && (
        <div ref={keepInside} className="cv-pop" role="group" aria-label={title}>
          {typeof children === 'function' ? children(() => setOpen(false)) : children}
        </div>
      )}
    </div>
  )
}

/** Rendered only while it is open: what can be done is found out here. */
function ArrangeMenu({
  run,
  can,
  onFindRelations
}: {
  run: (as: ArrangeAs) => void
  can: (as: ArrangeAs) => boolean
  onFindRelations: (() => void) | null
}): JSX.Element {
  const t = useT()
  const item = ([as, icon, title]: [ArrangeAs, IconName, TranslationKey], named: boolean): JSX.Element => {
    const possible = can(as)
    return (
      <button
        key={as}
        type="button"
        className={named ? 'cv-arrange__way' : 'cv-btn'}
        title={possible ? (named ? undefined : t(title)) : `${t(title)}. ${t('canvas.noChange')}`}
        aria-label={t(title)}
        disabled={!possible}
        onClick={() => run(as)}
      >
        <Icon name={icon} size={15} />
        {named && <span>{t(title)}</span>}
      </button>
    )
  }
  return (
    <div className="cv-arrange">
      {onFindRelations && (
        <button type="button" className="cv-arrange__way cv-arrange__way--find" title={t('collect.relationsAbout')} onClick={onFindRelations}>
          <Icon name="layLinks" size={15} />
          <span>
            {t('canvas.layLinks')}
            <small>{t('canvas.noRelations')}</small>
          </span>
        </button>
      )}
      {LAYOUTS.filter(([as]) => !(onFindRelations && as === 'links')).map((l) => item(l, true))}
      <div className="cv-arrange__title">{t('canvas.alignTitle')}</div>
      <div className="cv-arrange__icons">{ALIGNMENTS.map((a) => item(a, false))}</div>
    </div>
  )
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  show,
  onChange,
  onEnd
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  show: string
  onChange: (v: number) => void
  onEnd: () => void
}): JSX.Element {
  // The handle goes where the pointer is, not from one step to the next.
  const [held, setHeld] = useState<number | null>(null)
  const change = (v: number): void => {
    const next = Math.min(max, Math.max(min, Math.round(v / step) * step))
    if (next !== value) onChange(next)
  }
  const end = (): void => {
    setHeld(null)
    onEnd()
  }
  return (
    <label className="cv-slider" title={label}>
      <span className="cv-slider__label">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step="any"
        value={held ?? value}
        aria-label={label}
        aria-valuetext={show}
        onChange={(e) => {
          setHeld(Number(e.target.value))
          change(Number(e.target.value))
        }}
        onKeyDown={(e) => {
          const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 }[e.key]
          if (!by) return
          e.preventDefault()
          change(value + by * step)
        }}
        onPointerUp={end}
        onPointerCancel={end}
        onKeyUp={end}
        onBlur={end}
      />
      <span className="cv-slider__value">{show}</span>
    </label>
  )
}

const SHAPES: ShapeKind[] = ['rect', 'round', 'ellipse', 'diamond', 'triangle']
const ALIGN_ICONS = { left: 'alignLeft', center: 'alignCenter', right: 'alignRight' } as const
const MARKS = ['bold', 'italic', 'underline', 'strike'] as const
type Mark = (typeof MARKS)[number]
const LISTS = [
  ['bulletList', 'listBullet', 'fmt.bulletList'],
  ['orderedList', 'listOrdered', 'fmt.orderedList']
] as const
/** What can be done with the places of several things. */
export type ArrangeAs = 'links' | LayAs | AlignTo | 'spreadX' | 'spreadY'
const LAYOUTS: Array<[ArrangeAs, IconName, TranslationKey]> = [
  ['links', 'layLinks', 'canvas.layLinks'],
  ['grid', 'layGrid', 'canvas.layGrid'],
  ['row', 'layRow', 'canvas.layRow'],
  ['column', 'layColumn', 'canvas.layColumn']
]
const ALIGNMENTS: Array<[ArrangeAs, IconName, TranslationKey]> = [
  ['left', 'objLeft', 'canvas.alignLeft'],
  ['centerX', 'objCenterX', 'canvas.alignCenterX'],
  ['right', 'objRight', 'canvas.alignRight'],
  ['top', 'objTop', 'canvas.alignTop'],
  ['centerY', 'objCenterY', 'canvas.alignCenterY'],
  ['bottom', 'objBottom', 'canvas.alignBottom'],
  ['spreadX', 'distributeX', 'canvas.distributeX'],
  ['spreadY', 'distributeY', 'canvas.distributeY']
]

/** Texts of a rich text's nodes, all of them. */
function everyText(doc: RichDoc, test: (n: ProseMirrorNode) => boolean): boolean {
  let any = false
  const walk = (list: ProseMirrorNode[]): boolean =>
    list.every((n) => {
      if (n.type === 'text') {
        any = true
        return test(n)
      }
      return n.content ? walk(n.content) : true
    })
  return walk(doc.content) && any
}

const hasMark = (n: ProseMirrorNode, mark: Mark): boolean => (n.marks ?? []).some((m) => m.type === mark)

export const isAllMarked = (docs: RichDoc[], mark: Mark): boolean => {
  const filled = docs.filter((d) => everyText(d, () => true))
  return filled.length > 0 && filled.every((d) => everyText(d, (n) => hasMark(n, mark)))
}

/** Put a mark on the whole text, or take it off. */
export function markAll(doc: RichDoc, mark: Mark, on: boolean): RichDoc {
  const walk = (list: ProseMirrorNode[]): ProseMirrorNode[] =>
    list.map((n) => {
      if (n.type !== 'text') return n.content ? { ...n, content: walk(n.content) } : n
      const { marks = [], ...rest } = n
      const others = marks.filter((m) => m.type !== mark)
      const next = on ? [...others, { type: mark }] : others
      return next.length > 0 ? { ...rest, marks: next } : rest
    })
  return { type: 'doc', content: walk(doc.content) }
}

interface OptionsProps {
  tool: Tool
  tools: ToolSettings
  changeTools: ChangeTools
  /** Selected items; empty — the tool's own properties are shown. */
  items: CanvasItem[]
  textEditor: Editor | null
  /** Change the selected items; `end` closes the undo step. */
  onLook: (patch: Look) => void
  onEnd: () => void
  onMark: (mark: Mark, on: boolean) => void
  onArrange: (as: ArrangeAs) => void
  /** False for what would leave everything where it is. */
  canArrange: (as: ArrangeAs) => boolean
  /** Set when the selected cards have no relations to be arranged by. */
  onFindRelations: (() => void) | null
  onOpen: () => void
  /** Open the menu of the selection, or close it when it is open. */
  onMenu: (at: { x: number; y: number }, opener: Element) => void
  menuOpen: boolean
  onDelete: () => void
}

/** The bar over the canvas: properties of the selection, or of the tool. */
export function Options(props: OptionsProps): JSX.Element | null {
  const { tool, tools, changeTools, items, textEditor, onLook, onEnd } = props
  const t = useT()
  // Marks of the text being typed follow its caret.
  const [, redraw] = useState(0)
  useEffect(() => {
    if (!textEditor) return
    const update = (): void => redraw((n) => n + 1)
    textEditor.on('transaction', update)
    return () => {
      textEditor.off('transaction', update)
    }
  }, [textEditor])

  const picked = items.length > 0
  // Several items: the properties all of them have, with the first one's values.
  const look = picked
    ? items.map(lookOfItem).reduce((a, b) => {
        const both = Object.fromEntries(Object.entries(a).filter(([k]) => k in b)) as Look
        return { ...both, fillRequired: a.fillRequired || b.fillRequired }
      })
    : lookOfTool(tool, tools)
  const set = (patch: Look): void => {
    if (picked) onLook(patch)
    // With a tool in hand, what it has just drawn is selected: the next one is to look the same.
    changeTool(tool, changeTools, patch)
  }
  const once = (patch: Look): void => {
    set(patch)
    if (picked) onEnd()
  }
  const end = (): void => {
    if (picked) onEnd()
  }

  const docs = items.flatMap((i) => ('doc' in i ? [i.doc] : []))
  const allText = picked && docs.length === items.length
  const single = items.length === 1 ? items[0] : null
  const btn = (icon: IconName, title: string, run: () => void, active = false): JSX.Element => (
    <button
      key={title}
      type="button"
      className={`cv-btn${active ? ' is-active' : ''}`}
      title={title}
      aria-label={title}
      aria-pressed={active}
      onClick={run}
    >
      <Icon name={icon} size={15} />
    </button>
  )
  const sep = <span className="cv-sep" />

  // A shape has a line and a text: its line's properties open on a press.
  const compact = look.shape !== undefined && look.fontFamily !== undefined
  const shapes =
    look.shape !== undefined &&
    SHAPES.map((s) => btn(s, t(`canvas.shape.${s}`), () => once({ shape: s }), look.shape === s))
  const sliders = (
    <>
      {look.size !== undefined && (
        <Slider
          label={t('canvas.size')}
          value={look.size}
          min={1}
          max={look.maxSize ?? 80}
          step={1}
          show={String(Math.round(look.size))}
          onChange={(size) => set({ size })}
          onEnd={end}
        />
      )}
      {look.opacity !== undefined && (
        <Slider
          label={t('canvas.opacity')}
          value={Math.round(look.opacity * 100)}
          min={5}
          max={100}
          step={1}
          show={`${Math.round(look.opacity * 100)}%`}
          onChange={(v) => set({ opacity: v / 100 })}
          onEnd={end}
        />
      )}
      {look.smooth !== undefined && (
        <Slider
          label={t('canvas.smooth')}
          value={Math.round(look.smooth * 100)}
          min={0}
          max={100}
          step={1}
          show={`${Math.round(look.smooth * 100)}%`}
          onChange={(v) => set({ smooth: v / 100 })}
          onEnd={end}
        />
      )}
    </>
  )
  const dash = look.dash !== undefined && (
        <button
          type="button"
          className={`cv-btn${look.dash ? ' is-active' : ''}`}
          title={t('canvas.dash')}
          aria-label={t('canvas.dash')}
          aria-pressed={look.dash}
          onClick={() => once({ dash: !look.dash })}
        >
          <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M1 8h14" stroke="currentColor" strokeWidth="2" strokeDasharray="3.5 2" />
          </svg>
        </button>
      )

  const marks = textEditor || allText
    ?
        MARKS.map((m) => {
          const active = textEditor ? textEditor.isActive(m) : isAllMarked(docs, m)
          return btn(
            m,
            t(`fmt.${m}`),
            () => {
              if (textEditor) textEditor.chain().focus().toggleMark(m).run()
              else props.onMark(m, !active)
            },
            active
          )
        })
    : []
  const lists = textEditor &&
        LISTS.map(([list, icon, title]) =>
          btn(
            icon,
            t(title),
            () => {
              const chain = textEditor.chain().focus()
              if (list === 'bulletList') chain.toggleBulletList().run()
              else chain.toggleOrderedList().run()
            },
            textEditor.isActive(list)
          )
        )
  const aligns = look.align !== undefined &&
        (['left', 'center', 'right'] as const).map((a) =>
          btn(ALIGN_ICONS[a], t(`canvas.text.${a}`), () => once({ align: a }), look.align === a)
        )

  if (!picked && (tool === 'select' || tool === 'hand' || tool === 'frame')) return null

  return (
    <div className="canvas__options" onMouseDown={keepFocus} role="toolbar" aria-label={t('canvas.properties')}>
      {single && (single.type === 'card' || single.type === 'chapter') && (
        <button type="button" className="cv-btn cv-btn--text" onClick={props.onOpen}>
          {t(single.type === 'card' ? 'canvas.openCard' : 'canvas.openChapter')}
        </button>
      )}
      {shapes && compact && look.shape && (
        <Popover title={t('canvas.tool.shape')} icon={<Icon name={look.shape} size={15} />}>
          <div className="cv-pop__row">{shapes}</div>
        </Popover>
      )}
      {shapes && !compact && (
        <>
          {shapes}
          {sep}
        </>
      )}
      {look.color !== undefined && (
        <ColorButton value={look.color} title={t('canvas.color')} opacity={look.fill === undefined ? look.opacity : 1} onChange={(c) => c && set({ color: c })} onEnd={end} />
      )}
      {look.fill !== undefined && (
        <ColorButton
          value={look.fill}
          title={t('canvas.fill')}
          allowNone={!look.fillRequired}
          onChange={(c) => set({ fill: c })}
          onEnd={end}
        />
      )}
      {compact ? (
        <Popover title={t('canvas.outline')} icon={LINE_ICON}>
          <div className="cv-pop__sliders">{sliders}</div>
          <label className="cv-settings__row">
            <span>{t('canvas.dash')}</span>
            <input
              type="checkbox"
              className="switch"
              checked={look.dash}
              onChange={(e) => once({ dash: e.target.checked })}
            />
          </label>
        </Popover>
      ) : (
        sliders
      )}
      {!picked && tool === 'eraser' && (
        <span className="cv-segment" role="group" aria-label={t('canvas.tool.eraser')}>
          {[false, true].map((whole) => (
            <button
              key={String(whole)}
              type="button"
              className={tools.eraser.whole === whole ? 'is-active' : ''}
              aria-pressed={tools.eraser.whole === whole}
              onClick={() => changeTools('eraser', { whole })}
            >
              {t(whole ? 'canvas.eraseWhole' : 'canvas.erasePart')}
            </button>
          ))}
        </span>
      )}
      {!compact && dash}
      {look.arrows !== undefined && (
        <select
          className="cv-select"
          title={t('canvas.arrows')}
          aria-label={t('canvas.arrows')}
          value={look.arrows}
          onChange={(e) => once({ arrows: e.target.value as Look['arrows'] })}
        >
          <option value="end">{t('canvas.arrowEnd')}</option>
          <option value="both">{t('canvas.arrowBoth')}</option>
          <option value="none">{t('canvas.arrowNone')}</option>
        </select>
      )}
      {look.curve !== undefined && (
        <select
          className="cv-select"
          title={t('canvas.line')}
          aria-label={t('canvas.line')}
          value={look.curve}
          onChange={(e) => once({ curve: e.target.value as Look['curve'] })}
        >
          <option value="curve">{t('canvas.lineCurve')}</option>
          <option value="straight">{t('canvas.lineStraight')}</option>
        </select>
      )}
      {look.fontFamily !== undefined && (
        <>
          {look.color !== undefined && sep}
          <FontSelect
            className="cv-select cv-select--font"
            value={look.fontFamily || DEFAULT_TOOLS.text.fontFamily}
            onChange={(fontFamily) => once({ fontFamily })}
          />
          <NumberField
            value={look.fontSize ?? 16}
            min={8}
            max={200}
            presets={[12, 14, 16, 18, 20, 24, 32, 48, 64, 96]}
            onCommit={(fontSize) => once({ fontSize })}
          />
        </>
      )}
      {look.textColor !== undefined && (
        <ColorButton
          value={look.textColor}
          title={t('canvas.textColor')}
          onChange={(c) => c && set({ textColor: c })}
          onEnd={end}
        />
      )}
      {compact ? (
        <>
          {marks.slice(0, 2)}
          <Popover title={t('canvas.textStyle')} icon={<Icon name={ALIGN_ICONS[look.align ?? 'center']} size={15} />}>
            <div className="cv-pop__row">
              {marks.slice(2)}
              {lists}
              {aligns}
            </div>
          </Popover>
        </>
      ) : (
        <>
          {marks}
          {lists}
          {aligns}
        </>
      )}
      {items.length > 1 && (
        <>
          {sep}
          <Popover
            title={t('canvas.arrangeAs')}
            icon={
              <>
                <Icon name="layGrid" size={15} />
                <span className="cv-btn__label">{t('canvas.arrangeAs')}</span>
              </>
            }
          >
            {(close) => (
              <ArrangeMenu
                run={props.onArrange}
                can={props.canArrange}
                onFindRelations={
                  props.onFindRelations &&
                  (() => {
                    close()
                    props.onFindRelations?.()
                  })
                }
              />
            )}
          </Popover>
        </>
      )}
      {picked && !textEditor && (
        <>
          {sep}
          <button
            type="button"
            className={`cv-btn${props.menuOpen ? ' is-active' : ''}`}
            title={t('canvas.more')}
            aria-label={t('canvas.more')}
            aria-haspopup="menu"
            aria-expanded={props.menuOpen}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              props.onMenu({ x: r.left, y: r.bottom + 4 }, e.currentTarget)
            }}
          >
            <Icon name="more" size={15} />
          </button>
          {btn('trash', t('common.delete'), props.onDelete)}
        </>
      )}
    </div>
  )
}
