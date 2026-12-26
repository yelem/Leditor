import { useEffect, useRef, type ReactNode } from 'react'
import { useT } from '@renderer/lib/i18n'
import { useFrameDim } from '@renderer/lib/frame-dim'
import { Icon } from '@renderer/components/common/Icon'
// The same shell, cards and rows as the export dialog.
import '@renderer/components/Export/export.css'
import '@renderer/components/Settings/settings.css'
import '@renderer/components/ChatPanel/context-dialog.css'
import './cards.css'

interface DialogProps {
  title: string
  footer: ReactNode
  /** A question is asked over the dialog: Escape is for it. */
  blocked?: boolean
  /** A list and a form side by side. */
  wide?: boolean
  onClose: () => void
  children: ReactNode
}

export function Dialog({ title, footer, blocked = false, wide = false, onClose, children }: DialogProps): JSX.Element {
  const t = useT()
  useFrameDim(true)
  const live = useRef({ blocked, onClose })
  live.current = { blocked, onClose }
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.defaultPrevented && !live.current.blocked) live.current.onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <div className="export__backdrop" onMouseDown={onClose}>
      <div className={`export${wide ? ' export--wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => e.stopPropagation()}>
        <header className="export__header">
          <h2 className="export__title">{title}</h2>
          <button type="button" className="settings__close" onClick={onClose} aria-label={t('common.close')}>
            <Icon name="x" />
          </button>
        </header>
        <div className="export__body">{children}</div>
        <footer className="export__footer">{footer}</footer>
      </div>
    </div>
  )
}
