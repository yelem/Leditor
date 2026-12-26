import { memo } from 'react'
import { useProject, useUi } from '@renderer/store'
import { useT } from '@renderer/lib/i18n'
import { formatShortcut } from '@renderer/components/Palette/commands'
import { useBookCanvas } from '@renderer/components/Canvas/book-canvas'

/**
 * The text of the book or its canvas: tabs at the head of the middle column,
 * on one line with the tabs of the side panels and of the same look. The
 * toolbar around them draws anew at every key press, the tabs need not.
 */
export const CenterTabs = memo(function CenterTabs(): JSX.Element | null {
  const t = useT()
  const { canvasId } = useProject()
  const { focusMode } = useUi()
  const { show, hide } = useBookCanvas()
  // Writing without distractions: the shortcut still works.
  if (focusMode) return null
  const tab = (on: boolean): string => `center-tabs__tab${on ? ' is-active' : ''}`
  return (
    <div className="center-tabs" role="tablist" aria-label={t('toolbar.switch')}>
      <button type="button" role="tab" aria-selected={!canvasId} className={tab(!canvasId)} onClick={hide}>
        {t('toolbar.text')}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={!!canvasId}
        className={tab(!!canvasId)}
        title={`${t('toolbar.canvasTitle')} (${formatShortcut({ code: 'KeyM', shift: true })})`}
        onClick={show}
      >
        {t('toolbar.canvas')}
      </button>
    </div>
  )
})
