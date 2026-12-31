import { useCallback, useEffect, useState } from 'react'
import type { BackupInfo } from '@shared/backup-types'
import { useProject, useSettings } from '@renderer/store'
import { ConfirmDialog } from '@renderer/components/common/ConfirmDialog'
import { LANGUAGE_LOCALES } from '@shared/i18n'
import { useT } from '@renderer/lib/i18n'
import { flushAll } from '@renderer/lib/flush-registry'
import { ipcErrorText } from '@renderer/lib/ipc-error'
import { REASON_KEYS, formatDate } from './backup-text'
import './backups.css'
import { Icon } from '@renderer/components/common/Icon'
import { useFrameDim } from '@renderer/lib/frame-dim'

export function BackupsDialog({ onClose: close }: { onClose: () => void }): JSX.Element {
  // The OS-drawn window frame cannot be covered by the backdrop: darken it too.
  useFrameDim(true)
  const t = useT()
  const { settings } = useSettings()
  const locale = LANGUAGE_LOCALES[settings.language]
  const { projectPath, restoreBackup } = useProject()
  const [list, setList] = useState<BackupInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  // A restore or a copy goes on without the dialog, and the text could be typed in meanwhile.
  const onClose = useCallback(() => (busy ? undefined : close()), [busy, close])
  const [confirmRestore, setConfirmRestore] = useState<BackupInfo | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<BackupInfo | null>(null)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    if (!projectPath) return
    setLoading(true)
    try {
      setList(await window.api.backup.list(projectPath))
      setError(null)
    } catch (err) {
      setError(ipcErrorText(err))
    } finally {
      setLoading(false)
    }
  }, [projectPath])

  useEffect(() => void reload(), [reload])

  const asking = confirmRestore !== null || confirmDelete !== null
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !asking) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, asking])

  const handleSnapshot = async (): Promise<void> => {
    if (!projectPath) return
    setBusy(true)
    try {
      // The snapshot copies files on disk: the last edits go there first.
      if (!(await flushAll())) throw new Error(t('editor.errNotWritten'))
      await window.api.backup.snapshot(projectPath, 'manual')
      setError(null)
      await reload()
    } catch (err) {
      setError(ipcErrorText(err))
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (id: string): Promise<void> => {
    if (!projectPath) return
    setBusy(true)
    try {
      await window.api.backup.delete(projectPath, id)
      setError(null)
      await reload()
    } catch (err) {
      setError(ipcErrorText(err))
    } finally {
      setBusy(false)
    }
  }

  const doRestore = async (id: string): Promise<void> => {
    setConfirmRestore(null)
    setBusy(true)
    try {
      await restoreBackup(id)
      close()
    } catch (err) {
      setError(ipcErrorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="backups__backdrop" onMouseDown={onClose}>
      <div
        className="backups"
        role="dialog"
        aria-modal="true"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="backups__header">
          <h2 className="backups__title">{t('backups.title')}</h2>
          <button type="button" className="backups__close" onClick={onClose} aria-label={t('common.close')}>
            <Icon name="x" />
          </button>
        </header>

        <div className="backups__body">
          {error && (
            <p className="backups__error">
              {t('backups.error')}: {error}
            </p>
          )}
          {loading ? (
            <p className="backups__empty">{t('backups.loading')}</p>
          ) : list.length === 0 ? (
            <p className="backups__empty">{t('backups.empty')}</p>
          ) : (
            <ul className="backups__list">
              {list.map((b) => (
                <li key={b.id} className="backups__item">
                  <div className="backups__info">
                    <span className="backups__date">{formatDate(b.createdAt, locale)}</span>
                    <span className="backups__meta">
                      <span>{t(REASON_KEYS[b.reason])}</span>
                      <span>{t('backups.docs', { n: b.documentCount })}</span>
                    </span>
                  </div>
                  <div className="backups__actions">
                    <button
                      type="button"
                      className="backups__btn"
                      disabled={busy}
                      onClick={() => setConfirmRestore(b)}
                    >
                      {t('backups.restore')}
                    </button>
                    <button
                      type="button"
                      className="backups__btn backups__btn--danger"
                      disabled={busy}
                      onClick={() => setConfirmDelete(b)}
                      title={t('backups.deleteTitle')}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <footer className="backups__footer">
          <span className="backups__hint">
            {t('backups.hint')}
          </span>
          <button
            type="button"
            className="backups__snapshot"
            disabled={busy || !projectPath}
            onClick={() => void handleSnapshot()}
          >
            {t('backups.create')}
          </button>
        </footer>
      </div>

      {confirmRestore && (
        <ConfirmDialog
          title={t('backups.restoreTitle')}
          message={t('backups.restoreConfirm', { date: formatDate(confirmRestore.createdAt, locale) })}
          confirmLabel={t('backups.restore')}
          onConfirm={() => void doRestore(confirmRestore.id)}
          onCancel={() => setConfirmRestore(null)}
        />
      )}

      {confirmDelete && (
        <ConfirmDialog
          title={t('backups.deleteTitle')}
          message={t('backups.deleteConfirm', { date: formatDate(confirmDelete.createdAt, locale) })}
          confirmLabel={t('common.delete')}
          danger
          onConfirm={() => {
            setConfirmDelete(null)
            void handleDelete(confirmDelete.id)
          }}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </div>
  )
}
