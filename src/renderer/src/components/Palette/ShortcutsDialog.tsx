import { useEffect } from 'react'
import { useT, type TranslationKey } from '@renderer/lib/i18n'
import { formatShortcut, useCommands, type Command, type Shortcut } from './commands'
import './palette.css'
import { Icon } from '@renderer/components/common/Icon'
import { useFrameDim } from '@renderer/lib/frame-dim'

/** Editor shortcuts (tiptap's), listed for reference. */
const EDITOR_KEYS: Array<{ key: TranslationKey; keys: Shortcut }> = [
  { key: 'fmt.bold', keys: { code: 'KeyB' } },
  { key: 'fmt.italic', keys: { code: 'KeyI' } },
  { key: 'fmt.underline', keys: { code: 'KeyU' } },
  { key: 'fmt.strike', keys: { code: 'KeyS', shift: true } },
  { key: 'fmt.code', keys: { code: 'KeyE' } },
  { key: 'fmt.highlight', keys: { code: 'KeyH', shift: true } },
  { key: 'fmt.superscript', keys: { code: 'Period' } },
  { key: 'fmt.subscript', keys: { code: 'Comma' } },
  { key: 'fmt.heading1', keys: { code: 'Digit1', alt: true } },
  { key: 'fmt.heading2', keys: { code: 'Digit2', alt: true } },
  { key: 'fmt.heading3', keys: { code: 'Digit3', alt: true } },
  { key: 'fmt.bulletList', keys: { code: 'Digit8', shift: true } },
  { key: 'fmt.orderedList', keys: { code: 'Digit7', shift: true } },
  { key: 'fmt.taskList', keys: { code: 'Digit9', shift: true } },
  { key: 'fmt.quote', keys: { code: 'KeyB', shift: true } },
  { key: 'fmt.alignLeft', keys: { code: 'KeyL', shift: true } },
  { key: 'fmt.alignCenter', keys: { code: 'KeyE', shift: true } },
  { key: 'fmt.alignRight', keys: { code: 'KeyR', shift: true } },
  { key: 'fmt.alignJustify', keys: { code: 'KeyJ', shift: true } },
  { key: 'fmt.undo', keys: { code: 'KeyZ' } },
  { key: 'fmt.redo', keys: { code: 'KeyZ', shift: true } },
  { key: 'editor.zoomIn', keys: { code: 'Equal' } },
  { key: 'editor.zoomOut', keys: { code: 'Minus' } },
  { key: 'editor.zoomReset', keys: { code: 'Digit0' } }
]

const GROUPS: Array<{ id: Command['group']; key: TranslationKey }> = [
  { id: 'navigate', key: 'shortcuts.navigate' },
  { id: 'chapter', key: 'shortcuts.chapter' },
  { id: 'view', key: 'shortcuts.view' },
  { id: 'project', key: 'shortcuts.project' },
  { id: 'app', key: 'shortcuts.app' }
]

/** List of keyboard shortcuts (Ctrl+/). */
export function ShortcutsDialog({ onClose }: { onClose: () => void }): JSX.Element {
  // The OS-drawn window frame cannot be covered by the backdrop: darken it too.
  useFrameDim(true)
  const t = useT()
  const commands = useCommands()

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const row = (title: string, keys: Shortcut, id: string): JSX.Element => (
    <li className="shortcuts__row" key={id}>
      <span>{title}</span>
      <kbd className="shortcuts__kbd">{formatShortcut(keys)}</kbd>
    </li>
  )

  return (
    <div className="modal__backdrop" onMouseDown={onClose}>
      <div
        className="shortcuts"
        role="dialog"
        aria-modal="true"
        aria-label={t('shortcuts.title')}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="shortcuts__head">
          <h2 className="shortcuts__title">{t('shortcuts.title')}</h2>
          <button type="button" className="shortcuts__close" onClick={onClose} aria-label={t('common.close')}>
            <Icon name="x" />
          </button>
        </div>
        <div className="shortcuts__body">
          {/* Two explicit columns: app commands, editor keys. CSS columns
              would drop the first heading's top margin in the second column
              only, and the two headings would not line up. */}
          <div className="shortcuts__col">
            {GROUPS.map((g) => {
              const list = commands.filter((c) => c.group === g.id && c.keys)
              if (list.length === 0) return null
              return (
                <section key={g.id}>
                  <h3 className="shortcuts__group">{t(g.key)}</h3>
                  <ul className="shortcuts__list">
                    {list.map((c) => row(c.title, c.keys as Shortcut, c.id))}
                  </ul>
                </section>
              )
            })}
          </div>
          <section className="shortcuts__col">
            <h3 className="shortcuts__group">{t('shortcuts.editor')}</h3>
            <ul className="shortcuts__list">
              {/* Button tooltips carry the key in brackets — it is in its own column here. */}
              {EDITOR_KEYS.map((k) => row(t(k.key).replace(/\s*\([^)]*\)$/, ''), k.keys, k.key))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  )
}
