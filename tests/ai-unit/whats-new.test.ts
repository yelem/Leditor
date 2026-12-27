import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import { UI_LANGUAGES } from '@shared/settings-types'
import { CHANGE_KINDS, compareVersions, notesBetween, parseNotes } from '@shared/whats-new'

const FILE = fs.readFileSync('src/shared/whats-new.json', 'utf8')
const VERSION = (JSON.parse(fs.readFileSync('package.json', 'utf8')) as { version: string }).version

test('versions compare by number', () => {
  assert.ok(compareVersions('1.0.9', '1.0.10') < 0)
  assert.ok(compareVersions('1.1.0', '1.0.99') > 0)
  assert.equal(compareVersions('1.0.42', '1.0.42'), 0)
})

test('the version being built has its notes, the same lines in every language', () => {
  const notes = parseNotes(FILE)
  assert.equal(notes[0].version, VERSION, 'add the new version to src/shared/whats-new.json')
  for (const n of notes) {
    assert.ok(CHANGE_KINDS.some((k) => n.en[k]), `${n.version} is empty`)
    for (const k of CHANGE_KINDS) {
      for (const lang of UI_LANGUAGES) assert.equal(n[lang]?.[k]?.length, n.en[k]?.length, `${n.version} ${k} ${lang}`)
    }
  }
})

test('skipped versions are told too, the installed one is not', () => {
  const notes = parseNotes(JSON.stringify(['1.0.42', '1.0.44', '1.0.43', '1.0.45'].map((version) => ({ version }))))
  assert.deepEqual(notesBetween(notes, '1.0.42', '1.0.44').map((n) => n.version), ['1.0.44', '1.0.43'])
})

test('notes that are not ours are left out', () => {
  // Without releaseInfo electron-updater gives the html of the release page.
  assert.deepEqual(parseNotes('<p>Fixes</p>'), [])
  assert.deepEqual(parseNotes(null), [])
  assert.deepEqual(parseNotes('{"version":"1"}'), [])
  assert.deepEqual(parseNotes('[null, {"version":"2","en":{"added":["a",5]},"ru":{"added":"x"}}]'), [
    { version: '2', en: { added: ['a'] }, ru: {} }
  ])
})
