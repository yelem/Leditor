import { useEffect, useMemo, useState } from 'react'
import { LANGUAGE_LOCALES } from '@shared/i18n'
import { useSettings } from '@renderer/store'
import { useT } from '@renderer/lib/i18n'
import { Icon } from '@renderer/components/common/Icon'

/** The languages the text is checked in. */
function SpellLanguages(): JSX.Element | null {
  const t = useT()
  const { settings, patch } = useSettings()
  const [found, setFound] = useState<{ available: string[]; active: string[] } | null>(null)
  useEffect(() => {
    window.api.editor.spellLanguages().then(setFound).catch(() => undefined)
  }, [])
  const names = useMemo(() => {
    const of = new Intl.DisplayNames([LANGUAGE_LOCALES[settings.language]], { type: 'language' })
    return (code: string): string => {
      const name = of.of(code) ?? code
      return name[0].toLocaleUpperCase() + name.slice(1)
    }
  }, [settings.language])
  if (!found) return null
  const active = settings.spellLanguages ?? found.active
  const set = (spellLanguages: string[]): void => patch({ spellLanguages })
  const rest = found.available.filter((l) => !active.includes(l)).sort((a, b) => names(a).localeCompare(names(b)))
  return (
    <section className="settings__section">
      <h3 className="settings__heading">{t('spell.languages')}</h3>
      {active.length > 0 && (
        <ul className="dict-list">
          {active.map((l) => (
            <li key={l} className="dict-list__item">
              <span className="dict-list__word">{names(l)}</span>
              <button type="button" className="dict-list__remove" title={t('spell.removeLanguage')} onClick={() => set(active.filter((x) => x !== l))}>
                <Icon name="x" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="settings__field spell-add">
        <select className="settings__select" value="" aria-label={t('spell.addLanguage')} onChange={(e) => e.target.value && set([...active, e.target.value])}>
          <option value="">{t('spell.addLanguage')}</option>
          {rest.map((l) => (
            <option key={l} value={l}>
              {names(l)}
            </option>
          ))}
        </select>
      </div>
      <p className="settings__note">{t('spell.languagesNote')}</p>
    </section>
  )
}

/** Custom spelling dictionary management (list/add/remove). */
export function SpellSettingsSection(): JSX.Element {
  const t = useT()
  const [words, setWords] = useState<string[]>([])
  const [input, setInput] = useState('')

  const reload = (): void => {
    window.api.editor.listDictionary().then(setWords).catch(() => undefined)
  }

  useEffect(() => {
    reload()
  }, [])

  const add = async (): Promise<void> => {
    const w = input.trim()
    if (!w) return
    await window.api.editor.addToDictionary(w)
    setInput('')
    reload()
  }

  const remove = async (w: string): Promise<void> => {
    await window.api.editor.removeFromDictionary(w)
    reload()
  }

  const exportWords = async (): Promise<void> => {
    await window.api.editor.exportDictionary().catch(() => undefined)
  }

  const importWords = async (): Promise<void> => {
    const updated = await window.api.editor.importDictionary().catch(() => null)
    if (updated) setWords(updated)
  }

  return (
    <>
      <SpellLanguages />
      <section className="settings__section">
        <h3 className="settings__heading">{t('spell.heading')}</h3>
        <p className="settings__note">{t('spell.note')}</p>

        <div className="settings__field">
          <input
            className="dict-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void add()
            }}
            placeholder={t('spell.addPlaceholder')}
          />
          <button type="button" className="settings__minor-btn" onClick={() => void add()}>
            {t('spell.add')}
          </button>
        </div>

        <div className="settings__path-actions">
          <button type="button" className="settings__minor-btn" onClick={() => void importWords()}>
            {t('spell.import')}
          </button>
          <button
            type="button"
            className="settings__minor-btn"
            disabled={words.length === 0}
            onClick={() => void exportWords()}
          >
            {t('spell.export')}
          </button>
        </div>

        {words.length === 0 ? (
          <p className="dict-empty">{t('spell.empty')}</p>
        ) : (
          <ul className="dict-list">
            {words.map((w) => (
              <li key={w} className="dict-list__item">
                <span className="dict-list__word">{w}</span>
                <button
                  type="button"
                  className="dict-list__remove"
                  title={t('spell.removeWord')}
                  onClick={() => void remove(w)}
                >
                  <Icon name="x" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}
