import { useEffect, useState } from 'react'
import { useSettings } from '@renderer/store'
import { useT } from '@renderer/lib/i18n'
import { OWN_NOTES, WhatsNewDialog } from '@renderer/components/WhatsNew/WhatsNewDialog'
import { Icon } from '@renderer/components/common/Icon'
import { SUPPORT_URL } from '@renderer/lib/support'
import type { UpdateStatus } from '@shared/update-types'

/** Auto-update toggle, manual check, and live status. */
export function UpdateSettingsSection(): JSX.Element {
  const t = useT()
  const { settings, patch } = useSettings()
  const [version, setVersion] = useState('')
  const [status, setStatus] = useState<UpdateStatus>({ state: 'idle' })

  useEffect(() => {
    window.api.update.appVersion().then(setVersion).catch(() => undefined)
    window.api.update.current().then(setStatus).catch(() => undefined)
    return window.api.update.onStatus(setStatus)
  }, [])

  const statusText = (): string | null => {
    switch (status.state) {
      case 'checking':
        return t('update.checking')
      case 'available':
        return t('update.available', { version: status.version })
      case 'found':
        return t('update.found', { version: status.version })
      case 'not-available':
        return t('update.notAvailable')
      case 'downloading':
        return t('update.downloading', { percent: status.percent })
      case 'downloaded':
        return t(status.byHand ? 'update.byHand' : 'update.downloaded', { version: status.version })
      case 'error':
        return t(status.page ? 'update.downloadFailed' : 'update.error', { message: status.message })
      default:
        return null
    }
  }

  const [newsOpen, setNewsOpen] = useState(false)
  const text = statusText()
  const busy = status.state === 'checking' || status.state === 'downloading'

  return (
    <>
    <section className="settings__section">
      <h3 className="settings__heading">{t('settings.tabUpdate')}</h3>

      <div className="settings__field">
        <span className="settings__label">{t('update.currentVersion')}</span>
        <span>{version}</span>
      </div>

      <label className="settings__field settings__field--switch">
        <span>{t('update.autoCheck')}</span>
        <input
          type="checkbox"
          role="switch"
          className="switch"
          checked={settings.autoUpdate.enabled}
          onChange={(e) => patch({ autoUpdate: { enabled: e.target.checked } })}
        />
      </label>

      <div className="settings__path-actions">
        <button
          type="button"
          className="settings__minor-btn"
          disabled={busy}
          onClick={() => void window.api.update.check()}
        >
          {t('update.checkNow')}
        </button>
        <button type="button" className="settings__minor-btn" onClick={() => setNewsOpen(true)}>
          {t('update.whatsNew')}
        </button>
        {status.state === 'found' && (
          <button type="button" className="settings__minor-btn" onClick={() => void window.api.update.download()}>
            {t('update.download')}
          </button>
        )}
        {status.state === 'downloaded' && (
          <button
            type="button"
            className="settings__minor-btn"
            onClick={() => void window.api.update.install()}
          >
            {t(status.byHand ? 'update.closeAndOpen' : 'update.restartNow')}
          </button>
        )}
      </div>

      {text && <p className="settings__note">{text}</p>}
      {newsOpen && <WhatsNewDialog notes={OWN_NOTES} onClose={() => setNewsOpen(false)} />}
    </section>

    <section className="settings__section settings__support">
      <p className="settings__note">{t('support.note')}</p>
      <a className="settings__minor-btn settings__minor-btn--icon" href={SUPPORT_URL} target="_blank" rel="noreferrer">
        <Icon name="heart" size={14} /> {t('support.button')}
      </a>
    </section>
    </>
  )
}
