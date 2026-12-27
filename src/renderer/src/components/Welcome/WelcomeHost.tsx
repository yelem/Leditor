import { useEffect, useRef, useState } from 'react'
import { useSettings } from '@renderer/store'
import { useT } from '@renderer/lib/i18n'
import { useFrameDim } from '@renderer/lib/frame-dim'
import { usedBefore } from '@renderer/lib/used-before'
import { LanguageSelect } from '@renderer/components/common/LanguageSelect'
import { UI_LANGUAGES, type QuoteStyle, type UiLanguage } from '@shared/settings-types'
import '@renderer/components/common/modal.css'
import '@renderer/components/Settings/settings.css'
import './welcome.css'

/** Quotes set while typing, where one of the offered styles is the usual one. */
const QUOTES: Partial<Record<UiLanguage, QuoteStyle>> = {
  de: 'german',
  es: 'guillemets',
  fr: 'guillemets',
  it: 'guillemets',
  ru: 'guillemets',
  uk: 'guillemets'
}

/** The language of the system, if the app speaks it. */
function systemLanguage(): UiLanguage {
  for (const tag of navigator.languages) {
    const found = UI_LANGUAGES.find((l) => l === tag.slice(0, 2).toLowerCase())
    if (found) return found
  }
  return 'en'
}

/** Questions of the very first start: the language, the theme, the assistant or none. */
export function WelcomeHost(): JSX.Element | null {
  const { settings, loaded } = useSettings()
  return loaded && !settings.welcomed && !usedBefore ? <WelcomeDialog /> : null
}

function WelcomeDialog(): JSX.Element {
  useFrameDim(true)
  const t = useT()
  const { settings, patch } = useSettings()
  const [assistant, setAssistant] = useState(true)
  const startRef = useRef<HTMLButtonElement>(null)

  // Asked in the language of the system from the start.
  const asked = useRef(false)
  useEffect(() => {
    startRef.current?.focus()
    if (asked.current) return
    asked.current = true
    const language = systemLanguage()
    if (language !== settings.language) patch({ language })
  }, [settings.language, patch])

  const start = (): void => {
    const { language, ai, typography, exportMeta } = settings
    patch({
      welcomed: true,
      ai: { ...ai, enabled: assistant },
      typography: { ...typography, quotes: QUOTES[language] ?? 'off' },
      exportMeta: { ...exportMeta, language }
    })
  }

  return (
    <div className="modal__backdrop">
      <div className="modal welcome" role="dialog" aria-modal="true" aria-label={t('welcome.title')}>
        <h2 className="modal__title">{t('welcome.title')}</h2>

        <div className="welcome__row">
          <span>{t('settings.language')}</span>
          <LanguageSelect value={settings.language} onChange={(language) => patch({ language })} />
        </div>
        <div className="welcome__row">
          <span>{t('settings.theme')}</span>
          <div className="settings__segmented">
            {(['light', 'dark'] as const).map((theme) => (
              <button key={theme} type="button" className={settings.theme === theme ? 'is-active' : ''} onClick={() => patch({ theme })}>
                {t(`settings.${theme}`)}
              </button>
            ))}
          </div>
        </div>

        <fieldset className="welcome__choice">
          <legend>{t('settings.tabAi')}</legend>
          {([true, false] as const).map((on) => (
            <label key={String(on)} className={`welcome__option${assistant === on ? ' is-active' : ''}`}>
              <input type="radio" name="assistant" checked={assistant === on} onChange={() => setAssistant(on)} />
              <span>
                <b>{t(on ? 'welcome.with' : 'welcome.without')}</b>
                <small>{t(on ? 'welcome.withAbout' : 'welcome.withoutAbout')}</small>
              </span>
            </label>
          ))}
        </fieldset>

        <div className="modal__actions welcome__actions">
          <span className="welcome__later">{t('welcome.later')}</span>
          <button ref={startRef} type="button" className="modal__btn modal__btn--primary" onClick={start}>
            {t('welcome.start')}
          </button>
        </div>
      </div>
    </div>
  )
}
