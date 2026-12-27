import { LANGUAGE_CODES, LANGUAGE_LABELS } from '@shared/i18n'
import { UI_LANGUAGES, type UiLanguage } from '@shared/settings-types'
import { useT } from '@renderer/lib/i18n'

/** Interface language, each named in itself. */
export function LanguageSelect({ value, onChange }: { value: UiLanguage; onChange: (language: UiLanguage) => void }): JSX.Element {
  const t = useT()
  return (
    <select
      className="settings__select settings__language"
      aria-label={t('settings.language')}
      value={value}
      onChange={(e) => onChange(e.target.value as UiLanguage)}
    >
      {UI_LANGUAGES.map((lang) => (
        <option key={lang} value={lang} lang={LANGUAGE_CODES[lang]}>
          {LANGUAGE_LABELS[lang]}
        </option>
      ))}
    </select>
  )
}
