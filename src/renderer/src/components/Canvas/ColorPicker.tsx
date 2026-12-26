import { useEffect, useRef, useState } from 'react'
import { useT } from '@renderer/lib/i18n'
import { Icon } from '@renderer/components/common/Icon'
import { type Hsv, hexToHsv, hsvToHex, parseHex } from './color'

/** The system's own picker of a color anywhere on the screen. */
type EyeDropperClass = new () => { open: () => Promise<{ sRGBHex: string }> }
const eyeDropper = (window as unknown as { EyeDropper?: EyeDropperClass }).EyeDropper

const clamp = (n: number): number => Math.min(1, Math.max(0, n))

/** Any color: a field of its shades, its hue, its code. */
export function ColorPicker({
  value,
  onChange,
  onEnd
}: {
  value: string
  onChange: (hex: string) => void
  onEnd: () => void
}): JSX.Element {
  const t = useT()
  // Kept apart from the color: gray has no hue, and black has no saturation.
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(value))
  const [typed, setTyped] = useState<string | null>(null)
  const field = useRef<HTMLDivElement>(null)
  const shown = hsvToHex(hsv)

  // Changed from outside (a color of the palette, undo).
  const shownRef = useRef(shown)
  shownRef.current = shown
  useEffect(() => {
    if (value.toLowerCase() !== shownRef.current) setHsv(hexToHsv(value))
  }, [value])

  const set = (next: Hsv): void => {
    setHsv(next)
    setTyped(null)
    onChange(hsvToHex(next))
  }
  const at = (e: React.PointerEvent): void => {
    const r = field.current?.getBoundingClientRect()
    if (r) set({ h: hsv.h, s: clamp((e.clientX - r.left) / r.width), v: 1 - clamp((e.clientY - r.top) / r.height) })
  }
  const take = (text: string): void => {
    setTyped(text)
    const hex = parseHex(text)
    if (!hex) return
    setHsv(hexToHsv(hex))
    onChange(hex)
  }

  return (
    <div className="cv-picker-color">
      <div
        ref={field}
        className="cv-shades"
        role="slider"
        tabIndex={0}
        aria-label={t('canvas.shade')}
        aria-valuenow={Math.round(hsv.v * 100)}
        aria-valuetext={shown}
        style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hsv.h} 100% 50%))` }}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          at(e)
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && at(e)}
        onLostPointerCapture={onEnd}
        onKeyDown={(e) => {
          const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]
          if (!step) return
          e.preventDefault()
          e.stopPropagation()
          set({ h: hsv.h, s: clamp(hsv.s + step[0] * 0.02), v: clamp(hsv.v + step[1] * 0.02) })
        }}
        onKeyUp={onEnd}
      >
        <span className="cv-shades__at" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: shown }} />
      </div>
      <input
        type="range"
        className="cv-hue"
        min={0}
        max={359}
        step={1}
        value={Math.round(hsv.h)}
        aria-label={t('canvas.hue')}
        style={{
          background: 'linear-gradient(to right, #f00, #ff0 17%, #0f0 33%, #0ff 50%, #00f 67%, #f0f 83%, #f00)',
          color: `hsl(${hsv.h} 100% 50%)`
        }}
        onChange={(e) => set({ ...hsv, h: Number(e.target.value) })}
        onPointerUp={onEnd}
        onKeyUp={onEnd}
      />
      <div className="cv-hex">
        <span className="cv-hex__now" style={{ background: shown }} />
        <input
          type="text"
          value={typed ?? shown.toUpperCase()}
          maxLength={7}
          spellCheck={false}
          aria-label={t('canvas.hex')}
          onFocus={(e) => e.target.select()}
          onChange={(e) => take(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
          onBlur={() => {
            setTyped(null)
            onEnd()
          }}
        />
        {eyeDropper && (
          <button
            type="button"
            className="cv-btn"
            title={t('canvas.eyedropper')}
            aria-label={t('canvas.eyedropper')}
            onClick={() => {
              new eyeDropper()
                .open()
                .then((r) => {
                  const hex = parseHex(r.sRGBHex)
                  if (hex) take(hex)
                  setTyped(null)
                  onEnd()
                })
                .catch(() => {
                  /* Escape: nothing was picked */
                })
            }}
          >
            <Icon name="pipette" size={15} />
          </button>
        )}
      </div>
    </div>
  )
}
