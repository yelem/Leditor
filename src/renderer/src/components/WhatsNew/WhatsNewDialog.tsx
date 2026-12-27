import { useEffect, useRef } from 'react'
import { useSettings } from '@renderer/store'
import { useT, type TranslationKey } from '@renderer/lib/i18n'
import { useFrameDim } from '@renderer/lib/frame-dim'
import { CHANGE_KINDS, readNotes, type ChangeKind, type VersionNotes } from '@shared/whats-new'
import { Icon } from '@renderer/components/common/Icon'
import { SUPPORT_URL } from '@renderer/lib/support'
import type { UpdateStatus } from '@shared/update-types'
import ownNotes from '@shared/whats-new.json'
import '@renderer/components/common/modal.css'
import './whats-new.css'

/** The notes this version carries. */
export const OWN_NOTES = readNotes(ownNotes)

const KIND_TITLE: Record<ChangeKind, TranslationKey> = {
  added: 'update.added',
  changed: 'update.changed',
  fixed: 'update.fixed'
}

/** "Text zoom: hold Ctrl…": what it is about stands out from how it works. */
function withLead(line: string): JSX.Element {
  const [, lead, rest] = /^([^:：.。]{2,48}[:：])\s*(.+)$/su.exec(line) ?? []
  if (!lead) return <>{line}</>
  return (
    <>
      <b>{lead.slice(0, -1)}</b>
      {rest[0].toLocaleUpperCase() + rest.slice(1)}
    </>
  )
}

/** An update to install, and how far it has come. */
export interface UpdateOffer {
  version: string
  notes: VersionNotes[]
  status: UpdateStatus
}

interface WhatsNewDialogProps {
  notes: VersionNotes[]
  /** An update: offers to get it or to install it. */
  offer?: UpdateOffer
  onClose: () => void
}

/** What changed: before an update is installed, after it, or from the settings. */
export function WhatsNewDialog({ notes, offer, onClose }: WhatsNewDialogProps): JSX.Element {
  const t = useT()
  const { settings } = useSettings()
  const mainRef = useRef<HTMLButtonElement>(null)
  useFrameDim(true)

  useEffect(() => {
    mainRef.current?.focus()
    // Before the window's other listeners: Escape closes this dialog only.
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const status = offer?.status
  const byHand = status?.state === 'downloaded' && status.byHand
  const title = offer
    ? t(status?.state === 'downloaded' ? 'update.readyVersion' : 'update.found', { version: offer.version })
    : notes.length === 1
      ? t('update.whatsNewIn', { version: notes[0].version })
      : t('update.whatsNew')

  return (
    <div className="modal__backdrop" onMouseDown={onClose}>
      <div
        className="modal whats-new"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 className="modal__title">{title}</h2>
        {notes.length > 0 && (
          <div className="whats-new__body" tabIndex={-1}>
            {notes.map((n) => (
              <section key={n.version}>
                {notes.length > 1 && <h3 className="whats-new__version">{n.version}</h3>}
                {CHANGE_KINDS.map((kind) => {
                  const lines = (n[settings.language] ?? n.en)[kind]
                  if (!lines) return null
                  return (
                    <div className="whats-new__group" key={kind}>
                      <h4 className="whats-new__kind">{t(KIND_TITLE[kind])}</h4>
                      <ul className="whats-new__list">
                        {lines.map((line) => (
                          <li key={line}>{withLead(line)}</li>
                        ))}
                      </ul>
                    </div>
                  )
                })}
              </section>
            ))}
          </div>
        )}
        {byHand && <p className="whats-new__status">{t('update.byHand')}</p>}
        {status?.state === 'downloading' && (
          <p className="whats-new__status" role="status">
            {t('update.downloading', { percent: status.percent })}
          </p>
        )}
        {status?.state === 'error' && (
          <p className="whats-new__status" role="alert">
            {t('update.downloadFailed', { message: status.message })}{' '}
            <a href={status.page} target="_blank" rel="noreferrer">
              {t('update.downloadPage')}
            </a>
          </p>
        )}
        <div className="modal__actions whats-new__actions">
          <a className="whats-new__support" href={SUPPORT_URL} target="_blank" rel="noreferrer" title={t('support.button')}>
            <Icon name="heart" size={14} /> {t('support.short')}
          </a>
          {status ? (
            <>
              <button type="button" className="modal__btn" onClick={onClose}>
                {t('update.later')}
              </button>
              <button
                ref={mainRef}
                type="button"
                className="modal__btn modal__btn--primary"
                disabled={status.state === 'downloading'}
                onClick={() => void (status.state === 'downloaded' ? window.api.update.install() : window.api.update.download())}
              >
                {t(status.state !== 'downloaded' ? 'update.download' : byHand ? 'update.closeAndOpen' : 'update.restartNow')}
              </button>
            </>
          ) : (
            <button ref={mainRef} type="button" className="modal__btn modal__btn--primary" onClick={onClose}>
              {t('common.close')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
