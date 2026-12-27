import { useState } from 'react'
import { useProject } from '@renderer/store'
import { useT } from '@renderer/lib/i18n'
import { ConfirmDialog } from '@renderer/components/common/ConfirmDialog'
import { Icon } from '@renderer/components/common/Icon'
import { useBookCanvas } from './book-canvas'
import { keepInside, useDismiss } from './Options'

/** The name of the open canvas, with a menu of the book's canvases under it. */
export function CanvasName({ id, title }: { id: string; title: string }): JSX.Element {
  const t = useT()
  const { openCanvas, renameTreeNode, trashNodes } = useProject()
  const { list, add } = useBookCanvas()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState<string | null>(null)
  const [confirm, setConfirm] = useState(false)
  const ref = useDismiss(open, () => setOpen(false))
  const run = (fn: () => void) => (): void => {
    setOpen(false)
    fn()
  }
  const rename = (): void => {
    const next = name?.trim()
    setName(null)
    if (next && next !== title) void renameTreeNode(id, next)
  }
  return (
    <div className="canvas__title" ref={ref}>
      {name !== null ? (
        <input
          className="canvas__rename"
          value={name}
          maxLength={200}
          autoFocus
          aria-label={t('tree.rename')}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setName(e.target.value)}
          onBlur={rename}
          onKeyDown={(e) => {
            if (e.key === 'Enter') rename()
            else if (e.key === 'Escape') setName(null)
          }}
        />
      ) : (
        <button
          type="button"
          className={`cv-btn cv-btn--text canvas__name-btn${open ? ' is-active' : ''}`}
          title={title}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span className="canvas__name">{title}</span>
          <Icon name="chevronDown" size={12} />
        </button>
      )}
      {open && (
        <div ref={keepInside} className="cv-pop canvas__list" role="menu">
          {list.map((c) => (
            <button key={c.id} type="button" role="menuitem" className={`canvas__list-item${c.id === id ? ' is-active' : ''}`} onClick={run(() => openCanvas(c.id))}>
              <Icon name="canvas" size={14} />
              <span>{c.title}</span>
            </button>
          ))}
          <span className="canvas__list-sep" />
          <button type="button" role="menuitem" className="canvas__list-item" onClick={run(() => void add())}>
            {t('canvas.another')}
          </button>
          <button type="button" role="menuitem" className="canvas__list-item" onClick={run(() => setName(title))}>
            {t('tree.rename')}
          </button>
          <button type="button" role="menuitem" className="canvas__list-item is-danger" onClick={run(() => setConfirm(true))}>
            {t('common.delete')}
          </button>
        </div>
      )}
      {confirm && (
        <ConfirmDialog
          title={t('canvas.delete')}
          message={t('tree.moveToTrashOne', { title })}
          confirmLabel={t('tree.toTrash')}
          danger
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false)
            void trashNodes([id])
          }}
        />
      )}
    </div>
  )
}
