import { useState } from 'react'
import { useProject } from '@renderer/store'
import { useT } from '@renderer/lib/i18n'
import { Icon } from '@renderer/components/common/Icon'
import { ConfirmDialog } from '@renderer/components/common/ConfirmDialog'
import { NODE_ICONS } from '@renderer/components/FileTree/node-icons'
import './trash.css'

type PermanentTarget = { type: 'one'; id: string; title: string } | { type: 'all' }

/** Deleted chapters and folders, at the bottom of the side whatever panel it shows. */
export function Trash(): JSX.Element | null {
  const t = useT()
  const { manifest, restoreFromTrash, deleteFromTrash, emptyTrash } = useProject()
  const [trashOpen, setTrashOpen] = useState(false)
  const [confirmPermanent, setConfirmPermanent] = useState<PermanentTarget | null>(null)
  if (!manifest) return null
  const trash = manifest.trash ?? []

  return (
    <>
      <div className="trash">
        <button
          type="button"
          className="trash__header"
          onClick={() => setTrashOpen((o) => !o)}
        >
          <Icon name={trashOpen ? 'chevronDown' : 'chevronRight'} size={12} className="trash__twisty" />
          <Icon name="trash" size={13} className="trash__icon" />
          <span className="trash__title">{t('tree.trash')}</span>
          {trash.length > 0 && <span className="trash__count">{trash.length}</span>}
        </button>
        {trashOpen && (
          <div className="trash__body">
            {trash.length === 0 ? (
              <div className="trash__empty">{t('tree.trashEmpty')}</div>
            ) : (
              <>
                <ul className="trash__list">
                  {trash.map((item) => (
                    <li className="trash__item" key={item.node.id}>
                      <Icon name={NODE_ICONS[item.node.type]} size={14} className="tree__icon" />
                      <span className="trash__label" title={item.node.title}>
                        {item.node.title}
                      </span>
                      <button
                        type="button"
                        className="trash__act"
                        title={t('tree.restore')}
                        onClick={() => void restoreFromTrash(item.node.id)}
                      >
                        <Icon name="undo" size={13} />
                      </button>
                      <button
                        type="button"
                        className="trash__act trash__act--danger"
                        title={t('tree.deleteForever')}
                        onClick={() =>
                          setConfirmPermanent({ type: 'one', id: item.node.id, title: item.node.title })
                        }
                      >
                        <Icon name="trash" size={13} />
                      </button>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  className="trash__clear"
                  onClick={() => setConfirmPermanent({ type: 'all' })}
                >
                  {t('tree.emptyTrash')}
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {confirmPermanent && (
        <ConfirmDialog
          title={t('tree.deleteForever')}
          message={
            confirmPermanent.type === 'all'
              ? t('tree.emptyTrashConfirm')
              : t('tree.deleteForeverConfirm', { title: confirmPermanent.title })
          }
          confirmLabel={t('tree.deleteForever')}
          danger
          onConfirm={() => {
            if (confirmPermanent.type === 'all') void emptyTrash()
            else void deleteFromTrash(confirmPermanent.id)
            setConfirmPermanent(null)
          }}
          onCancel={() => setConfirmPermanent(null)}
        />
      )}
    </>
  )
}
