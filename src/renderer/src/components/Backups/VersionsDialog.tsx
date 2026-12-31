import { useEffect, useMemo, useState } from 'react'
import type { ChapterVersion } from '@shared/backup-types'
import type { DocumentContent } from '@shared/project-types'
import { documentToText } from '@shared/document-text'
import { LANGUAGE_LOCALES } from '@shared/i18n'
import { useProject, useSettings } from '@renderer/store'
import { useT } from '@renderer/lib/i18n'
import { flushAll } from '@renderer/lib/flush-registry'
import { useFrameDim } from '@renderer/lib/frame-dim'
import { ipcErrorText } from '@renderer/lib/ipc-error'
import { findNode } from '@renderer/lib/tree'
import { Icon } from '@renderer/components/common/Icon'
import { giveTask } from '@renderer/components/Editor/editor-tasks'
import { REASON_KEYS, formatDate } from './backup-text'
import './backups.css'

/** Earlier texts of one chapter, from the backups: read one, bring it back. */
export function VersionsDialog({ docId, onClose }: { docId: string; onClose: () => void }): JSX.Element {
  useFrameDim(true)
  const t = useT()
  const { settings } = useSettings()
  const locale = LANGUAGE_LOCALES[settings.language]
  const { projectPath, manifest, selectDocument } = useProject()
  const title = (manifest && findNode(manifest.tree, docId)?.title) ?? ''
  const [versions, setVersions] = useState<ChapterVersion[] | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [text, setText] = useState<{ id: string; doc: DocumentContent } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!projectPath) return
    let cancelled = false
    // The newest text on the disk is what the versions are compared with.
    void flushAll()
      .then(() => window.api.backup.versions(projectPath, docId))
      .then((list) => {
        if (cancelled) return
        setVersions(list)
        setChosen(list[0]?.id ?? null)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setVersions([])
        setError(ipcErrorText(err))
      })
    return () => {
      cancelled = true
    }
  }, [projectPath, docId])

  useEffect(() => {
    if (!projectPath || !chosen) return
    let cancelled = false
    window.api.backup
      .version(projectPath, chosen, docId)
      .then((doc) => !cancelled && setText({ id: chosen, doc }))
      .catch((err: unknown) => !cancelled && setError(ipcErrorText(err)))
    return () => {
      cancelled = true
    }
  }, [projectPath, chosen, docId])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const shown = text?.id === chosen ? text.doc : null
  const paragraphs = useMemo(() => (shown ? documentToText(shown).split('\n').filter((p) => p.trim()) : []), [shown])

  const restore = async (): Promise<void> => {
    if (!projectPath || !shown) return
    setBusy(true)
    try {
      // The text it replaces stays in the backups as well, not only in Undo.
      if (!(await flushAll())) throw new Error(t('editor.errNotWritten'))
      await window.api.backup.snapshot(projectPath, 'pre-restore')
      const done = giveTask({ docId, edits: null, replaceWith: shown })
      selectDocument(docId)
      if (!(await done)) throw new Error(t('versions.failed'))
      onClose()
    } catch (err) {
      setError(ipcErrorText(err))
      setBusy(false)
    }
  }

  return (
    <div className="backups__backdrop" onMouseDown={onClose}>
      <div
        className="backups backups--versions"
        role="dialog"
        aria-modal="true"
        aria-label={t('versions.title')}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="backups__header">
          <h2 className="backups__title">
            {t('versions.title')}
            <span className="backups__chapter">{title}</span>
          </h2>
          <button type="button" className="backups__close" onClick={onClose} aria-label={t('common.close')}>
            <Icon name="x" />
          </button>
        </header>
        {error && <p className="backups__error backups__error--bar">{error}</p>}
        {!versions ? (
          <p className="backups__empty">{t('backups.loading')}</p>
        ) : versions.length === 0 ? (
          <p className="backups__empty">{t('versions.empty')}</p>
        ) : (
          <div className="versions">
            <ul className="versions__list">
              {versions.map((v) => (
                <li key={v.id}>
                  <button
                    type="button"
                    className={`versions__item${v.id === chosen ? ' versions__item--on' : ''}`}
                    aria-pressed={v.id === chosen}
                    onClick={() => setChosen(v.id)}
                  >
                    <span className="backups__date">{formatDate(v.createdAt, locale)}</span>
                    <span className="backups__meta">
                      <span>{t('versions.words', { n: v.words.toLocaleString(locale) })}</span>
                      <span>{t(REASON_KEYS[v.reason])}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="versions__text" key={chosen} tabIndex={0}>
              {shown && paragraphs.length === 0 && <p className="backups__empty">{t('versions.blank')}</p>}
              {paragraphs.map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
          </div>
        )}
        <footer className="backups__footer">
          <span className="backups__hint">{t('versions.hint')}</span>
          <button type="button" className="backups__snapshot" disabled={busy || !shown} onClick={() => void restore()}>
            {t('backups.restore')}
          </button>
        </footer>
      </div>
    </div>
  )
}
