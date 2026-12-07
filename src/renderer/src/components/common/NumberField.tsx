import { useEffect, useRef, useState } from 'react'
import { useT } from '@renderer/lib/i18n'
import { Icon } from './Icon'
import './number-field.css'

interface NumberFieldProps {
  value: number
  onCommit: (value: number) => void
  min?: number
  max?: number
  step?: number
  suffix?: string
  /**
   * Common values offered in a dropdown, as in a word processor's font size
   * box. With presets the field is a combobox (type or pick); without, a spin
   * box with small up/down arrows.
   */
  presets?: number[]
}

/** Common text sizes (px) and line spacings, for the dropdowns. */
export const FONT_PX_PRESETS = [12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 28, 32]
export const LINE_HEIGHT_PRESETS = [1, 1.15, 1.2, 1.4, 1.5, 1.6, 1.8, 2]

/** Delay before a held arrow starts repeating, then the repeat interval (ms). */
const REPEAT_DELAY = 400
const REPEAT_EVERY = 70

/**
 * A number field the way word processors draw one: "13 pt" on the left, the
 * arrows (or the dropdown of presets) on the right. The number can be typed
 * (applied on Enter/blur, not snapped to the step); the arrow keys step it.
 * The value is clamped to [min, max]; invalid input is rolled back.
 */
export function NumberField({
  value,
  onCommit,
  min,
  max,
  step = 1,
  suffix,
  presets
}: NumberFieldProps): JSX.Element {
  const t = useT()
  const [text, setText] = useState(String(value))
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // The latest value, for a held arrow: it steps faster than props update.
  const current = useRef(value)
  const repeat = useRef<{ timer: number; interval: number } | null>(null)

  useEffect(() => {
    setText(String(value))
    current.current = value
  }, [value])

  useEffect(() => () => stopRepeat(), [])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [open])

  const decimals = Math.max(
    (String(step).split('.')[1] ?? '').length,
    ...(presets ?? []).map((p) => (String(p).split('.')[1] ?? '').length)
  )
  const clamp = (n: number): number => {
    if (min !== undefined) n = Math.max(min, n)
    if (max !== undefined) n = Math.min(max, n)
    return Number(n.toFixed(decimals))
  }

  const set = (n: number): void => {
    current.current = n
    setText(String(n))
    if (n !== value) onCommit(n)
  }

  const commit = (): void => {
    const parsed = Number(text.replace(',', '.'))
    if (!Number.isFinite(parsed) || text.trim() === '') {
      setText(String(value))
      return
    }
    set(clamp(parsed))
  }

  const stepBy = (dir: number): void => {
    const base = Number.isFinite(current.current) ? current.current : 0
    const n = clamp(base + dir * step)
    if (n !== current.current) set(n)
  }

  function stopRepeat(): void {
    if (!repeat.current) return
    clearTimeout(repeat.current.timer)
    clearInterval(repeat.current.interval)
    repeat.current = null
  }

  const startRepeat = (dir: number): void => {
    stopRepeat()
    stepBy(dir)
    const entry = { timer: 0, interval: 0 }
    entry.timer = window.setTimeout(() => {
      entry.interval = window.setInterval(() => stepBy(dir), REPEAT_EVERY)
    }, REPEAT_DELAY)
    repeat.current = entry
  }

  const atMin = min !== undefined && value <= min
  const atMax = max !== undefined && value >= max

  const arrow = (dir: number, disabled: boolean): JSX.Element => (
    <button
      type="button"
      className="numfield__arrow"
      tabIndex={-1}
      disabled={disabled}
      aria-label={dir > 0 ? t('common.increase') : t('common.decrease')}
      // Keep the focus where it is (the text, the dialog).
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (e.button === 0) startRepeat(dir)
      }}
      onPointerUp={stopRepeat}
      onPointerLeave={stopRepeat}
      onPointerCancel={stopRepeat}
    >
      <Icon name={dir > 0 ? 'chevronUp' : 'chevronDown'} size={11} stroke={2.4} />
    </button>
  )

  return (
    <div className={`numfield${open ? ' is-open' : ''}`} ref={rootRef}>
      <label className="numfield__value">
        {/* A hidden copy of the text sizes the input to the number, so the
            unit follows right after it. */}
        <span className="numfield__num">
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          className="numfield__input"
          size={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commit()
              setOpen(false)
              ;(e.target as HTMLInputElement).blur()
            } else if (e.key === 'Escape' && open) {
              e.stopPropagation()
              setOpen(false)
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              stepBy(1)
            } else if (e.key === 'ArrowDown') {
              e.preventDefault()
              if (e.altKey && presets) setOpen(true)
              else stepBy(-1)
            }
          }}
        />
        <span className="numfield__sizer" aria-hidden="true">
          {text + ' '}
        </span>
        </span>
        {suffix && <span className="numfield__suffix">{suffix}</span>}
      </label>

      {presets ? (
        <button
          type="button"
          className="numfield__drop"
          tabIndex={-1}
          aria-label={t('common.choose')}
          aria-haspopup="listbox"
          aria-expanded={open}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setOpen((o) => !o)}
        >
          <Icon name="chevronDown" size={12} />
        </button>
      ) : (
        <div className="numfield__arrows">
          {arrow(1, atMax)}
          {arrow(-1, atMin)}
        </div>
      )}

      {open && presets && (
        <ul className="numfield__menu" role="listbox">
          {presets.map((p) => (
            <li key={p}>
              <button
                type="button"
                role="option"
                aria-selected={p === value}
                className={`numfield__option${p === value ? ' is-active' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  set(clamp(p))
                  setOpen(false)
                }}
              >
                {p}
                {suffix && <span className="numfield__suffix">{suffix}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
