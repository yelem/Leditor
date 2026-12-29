import { useCallback, useEffect, useState } from 'react'
import type { RecoverableProject } from '@shared/backup-types'
import { LANGUAGE_LOCALES } from '@shared/i18n'
import { useProject, useSettings } from '@renderer/store'
import { useT } from '@renderer/lib/i18n'
import { useFrameDim } from '@renderer/lib/frame-dim'
import { ipcErrorText } from '@renderer/lib/ipc-error'
import { ConfirmDialog } from '@renderer/components/common/ConfirmDialog'
import { Icon } from '@renderer/components/common/Icon'
import { REASON_KEYS, formatDate } from './backup-text'
import './backups.css'

/** Projects whose folder is deleted or damaged, brought back from their backups. */
export function RecoverDialog({ onClose }: { onClose: () => void }): JSX.Element {
  useFrameDim(true)
  const t = useT()
  const { settings } = useSettings()
  const locale = LANGUAGE_LOCALES[settings.language]
  const { recoverProject } = useProject()
  const [projects, setProjects] = useState<RecoverableProject[] | null>(null)
  const [chosen, setChosen] = useState<Record<string, string>>({})
  const [forget, setForget] = useState<RecoverableProject | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    () =>
      window.api.backup.recoverable().then(setProjects, (err: unknown) => {
        setProjects([])
        setError(ipcErrorText(err))
      }),
    []
  )
  useEffect(() => void load(), [load])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !forget) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, forget])

  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await work()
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
        aria-label={t('recover.title')}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="backups__header">
          <h2 className="backups__title">{t('recover.title')}</h2>
          <button type="button" className="backups__close" onClick={onClose} aria-label={t('common.close')}>
            <Icon name="x" />
          </button>
        </header>
        <div className="backups__body">
          {error && <p className="backups__error">{error}</p>}
          {!projects ? (
            <p className="backups__empty">{t('backups.loading')}</p>
          ) : projects.length === 0 ? (
            <p className="backups__empty">{t('recover.empty')}</p>
          ) : (
            <ul className="backups__list">
              {projects.map((p) => {
                const id = chosen[p.key] ?? p.copies[0].id
                return (
                  <li key={p.key} className="backups__item recover__item">
                    <div className="backups__info">
                      <span className="backups__date">{p.title}</span>
                      <span className="recover__path" title={p.projectPath}>
                        {p.projectPath}
                      </span>
                    </div>
                    <div className="recover__row">
                      <select
                        className="settings__select recover__copy"
                        aria-label={t('recover.version')}
                        value={id}
                        onChange={(e) => setChosen((all) => ({ ...all, [p.key]: e.target.value }))}
                      >
                        {p.copies.map((c) => (
                          <option key={c.id} value={c.id}>
                            {formatDate(c.createdAt, locale)}, {t(REASON_KEYS[c.reason])}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="backups__btn"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            if (await recoverProject(p.key, id)) onClose()
                          })
                        }
                      >
                        {t('recover.do')}
                      </button>
                      {p.removable && (
                        <button
                          type="button"
                          className="backups__btn backups__btn--danger"
                          disabled={busy}
                          title={t('recover.forget')}
                          aria-label={t('recover.forget')}
                          onClick={() => setForget(p)}
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
        <footer className="backups__footer">
          <span className="backups__hint">{t('recover.hint')}</span>
        </footer>
      </div>
      {forget && (
        <ConfirmDialog
          title={t('recover.forget')}
          message={t('recover.forgetConfirm', { name: forget.title })}
          confirmLabel={t('common.delete')}
          danger
          onConfirm={() => {
            const { key } = forget
            setForget(null)
            void run(async () => {
              await window.api.backup.forget(key)
              await load()
            })
          }}
          onCancel={() => setForget(null)}
        />
      )}
    </div>
  )
}
