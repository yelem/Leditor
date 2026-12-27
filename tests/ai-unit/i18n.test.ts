import { test } from 'node:test'
import assert from 'node:assert/strict'
import { countWordsIn } from '@shared/document-text'
import { translate, LANGUAGE_CODES, LANGUAGE_LABELS, LANGUAGE_LOCALES, type TranslationKey } from '@shared/i18n'
import { en } from '@shared/i18n'
import { UI_LANGUAGES } from '@shared/settings-types'

const holes = (s: string): string => (s.match(/\{\w+\}/g) ?? []).sort().join()

test('every language has every text, with the same values to fill in', () => {
  for (const lang of UI_LANGUAGES) {
    assert.ok(LANGUAGE_CODES[lang] && LANGUAGE_LABELS[lang] && LANGUAGE_LOCALES[lang], lang)
    for (const key of Object.keys(en) as TranslationKey[]) {
      const text = translate(lang, key)
      assert.ok(text.trim(), `${lang} ${key} is empty`)
      assert.equal(holes(text), holes(en[key]), `${lang} ${key}`)
    }
  }
})

test('a Chinese or Japanese character is a word, as in Word', () => {
  assert.equal(countWordsIn('She came home.'), 3)
  assert.equal(countWordsIn('她回家了。'), 4)
  assert.equal(countWordsIn('家に帰った。'), 5)
  assert.equal(countWordsIn('Leditor 很好'), 3)
  assert.equal(countWordsIn(''), 0)
})
