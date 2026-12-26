import { useRef, useState } from 'react'
import type { Editor } from '@tiptap/react'
import { useT } from '@renderer/lib/i18n'
import { inkColor } from '@renderer/components/Canvas/ink'
import { useDismiss } from '@renderer/components/Canvas/Options'
import { Icon as UiIcon } from '@renderer/components/common/Icon'
import { Icon } from './Icons'
import {
  type HighlightColor,
  HIGHLIGHT_COLORS,
  applyHighlight,
  highlightColor,
  lastHighlight,
  rememberHighlight,
  toggleLastHighlight
} from './highlight'

const shade = (color: HighlightColor | null): string => (color ? inkColor(color) : 'var(--accent)')

/** The marker: a press marks with the color shown, the arrow opens the others. */
export function HighlightButton({ editor }: { editor: Editor | null }): JSX.Element {
  const t = useT()
  const [last, setLast] = useState(lastHighlight)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const ref = useDismiss(pos !== null, () => setPos(null))
  const mainRef = useRef<HTMLButtonElement>(null)
  const active = editor?.isActive('highlight') ?? false
  const current = active ? highlightColor(editor?.getAttributes('highlight').color) : undefined
  const keep = (e: React.MouseEvent): void => e.preventDefault()

  const open = (): void => {
    const rect = mainRef.current?.getBoundingClientRect()
    if (pos || !rect) setPos(null)
    else setPos({ left: Math.min(rect.left, window.innerWidth - 215), top: rect.bottom + 4 })
  }
  const pick = (color: HighlightColor | null | undefined): void => {
    setPos(null)
    if (color !== undefined) {
      rememberHighlight(color)
      setLast(color)
    }
    if (editor) applyHighlight(editor, color)
  }

  return (
    <div className="fmt__dropdown fmt__marker" ref={ref}>
      <button
        ref={mainRef}
        type="button"
        className={`fmt__btn${active ? ' is-active' : ''}`}
        title={t('fmt.highlight')}
        disabled={!editor}
        onMouseDown={keep}
        onClick={() => editor && toggleLastHighlight(editor)}
      >
        <Icon name="highlight" />
        <span className="fmt__marker-color" style={{ background: shade(last) }} />
      </button>
      <button
        type="button"
        className={`fmt__btn fmt__marker-more${pos ? ' is-active' : ''}`}
        title={t('fmt.highlightColor')}
        aria-label={t('fmt.highlightColor')}
        aria-expanded={pos !== null}
        disabled={!editor}
        onMouseDown={keep}
        onClick={open}
      >
        <UiIcon name="chevronDown" size={12} className="fmt__caret" />
      </button>
      {pos && (
        <div className="fmt__menu fmt__marker-menu" style={pos} onMouseDown={keep}>
          <div className="fmt__marker-colors" role="group" aria-label={t('fmt.highlightColor')}>
            {[null, ...HIGHLIGHT_COLORS].map((c) => {
              const name = c ? t(`canvas.color.${c}`) : t('fmt.highlightDefault')
              return (
                <button
                  key={c ?? 'accent'}
                  type="button"
                  className={`cv-color${current === c ? ' is-active' : ''}`}
                  title={name}
                  aria-label={name}
                  onClick={() => pick(c)}
                >
                  <span className="cv-swatch" style={{ background: shade(c) }} />
                </button>
              )
            })}
          </div>
          <button type="button" className="fmt__menu-item" disabled={!active} onClick={() => pick(undefined)}>
            {t('fmt.highlightRemove')}
          </button>
        </div>
      )}
    </div>
  )
}
