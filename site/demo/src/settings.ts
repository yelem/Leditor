import { DEFAULT_GLOBAL_SETTINGS, UI_LANGUAGES, type Theme, type UiLanguage } from '@shared/settings-types'
import { promises as fs } from './shims/fs'

/** The page that shows the demo may say ?lang=uk&theme=dark; else the browser decides. */
function language(asked: string | null): UiLanguage {
  for (const tag of [asked, ...navigator.languages]) {
    const code = tag?.slice(0, 2).toLowerCase()
    const known = UI_LANGUAGES.find((l) => l === code)
    if (known) return known
  }
  return 'en'
}

function theme(asked: string | null): Theme {
  if (asked === 'dark' || asked === 'light') return asked
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

/** Settings of someone past the first start, without the assistant. */
export async function writeSettings(): Promise<void> {
  const params = new URLSearchParams(location.search)
  await fs.mkdir('/userData', { recursive: true })
  await fs.writeFile(
    '/userData/settings.json',
    JSON.stringify({
      ...DEFAULT_GLOBAL_SETTINGS,
      welcomed: true,
      language: language(params.get('lang')),
      theme: theme(params.get('theme')),
      ai: { ...DEFAULT_GLOBAL_SETTINGS.ai, enabled: false },
      // The language of the book in the demo.
      exportMeta: { ...DEFAULT_GLOBAL_SETTINGS.exportMeta, language: 'en' }
    })
  )
}
