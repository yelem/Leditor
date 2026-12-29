import { app, type Session } from 'electron'
import type { GlobalSettings, UiLanguage } from '@shared/settings-types'

/** The dictionary of an interface language; Chinese and Japanese have none. */
const DICTIONARY: Partial<Record<UiLanguage, string>> = {
  de: 'de',
  en: 'en-US',
  es: 'es',
  fr: 'fr',
  it: 'it',
  pl: 'pl',
  pt: 'pt-BR',
  ru: 'ru',
  uk: 'uk'
}

/** Up to 1.0.49 these were on for everyone: kept for those who used it. */
export const formerSpellLanguages = (language: UiLanguage): string[] => [
  ...new Set(['uk', 'ru', 'en-US', DICTIONARY[language] ?? 'en-US'])
]

type SpellSettings = Pick<GlobalSettings, 'language' | 'exportMeta' | 'spellLanguages'>

/** The dictionaries in use: those chosen, or those of the interface, the book and the system. */
export function spellLanguages(settings: SpellSettings, available: string[]): string[] {
  const nearest = (tag: string): string | undefined =>
    available.includes(tag) ? tag : available.find((l) => l === tag.split('-')[0] || l.split('-')[0] === tag.split('-')[0])
  if (settings.spellLanguages) return settings.spellLanguages.filter((l) => available.includes(l))
  const system = app.getPreferredSystemLanguages()
  // English is spelled as the system spells it.
  const english = system.find((l) => l.startsWith('en-'))
  const own = [settings.language, settings.exportMeta.language].map((l) => (l === 'en' && english) || DICTIONARY[l as UiLanguage] || l)
  return [...new Set([...own, ...system].map(nearest).filter((l): l is string => l !== undefined))]
}

/** Spell checking in the languages of the settings. macOS finds the language itself. */
export function setSpellLanguages(session: Session, settings: SpellSettings): void {
  if (process.platform === 'darwin') return
  try {
    const wanted = spellLanguages(settings, session.availableSpellCheckerLanguages)
    if (wanted.join() === session.getSpellCheckerLanguages().join()) return
    session.setSpellCheckerLanguages(wanted)
  } catch {
    /* spell checker unavailable: not critical */
  }
}
