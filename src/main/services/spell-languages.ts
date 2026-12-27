import type { Session } from 'electron'
import type { UiLanguage } from '@shared/settings-types'

/** Checked in any case: the app began with these three. */
const ALWAYS = ['uk', 'ru', 'en-US']
/** The dictionary of an interface language; Chinese and Japanese have none. */
const DICTIONARY: Partial<Record<UiLanguage, string>> = { de: 'de', es: 'es', fr: 'fr', it: 'it', pl: 'pl', pt: 'pt-BR' }

/** Spell checking in the usual languages and the one of the interface. */
export function setSpellLanguages(session: Session, language: UiLanguage): void {
  try {
    const wanted = [...ALWAYS, DICTIONARY[language]].filter(
      (l): l is string => l !== undefined && session.availableSpellCheckerLanguages.includes(l)
    )
    if (wanted.length === 0 || wanted.join() === session.getSpellCheckerLanguages().join()) return
    session.setSpellCheckerLanguages(wanted)
  } catch {
    /* spell checker unavailable — not critical */
  }
}
