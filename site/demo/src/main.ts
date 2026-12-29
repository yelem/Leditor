import './globals'
import { showBar } from './bar'
import { startHost } from './host'
import { DEMO_PATH, FIRST_CHAPTER, writeNovel } from './novel'
import { writeSettings } from './settings'

await writeSettings()
await writeNovel()
await startHost()
await showBar()

// What the program would remember from the last time: the book, its chapter,
// and that the news of this version was seen.
localStorage.setItem('book-editor.lastProjectPath', DEMO_PATH)
localStorage.setItem(`book-editor.lastDoc:${DEMO_PATH}`, FIRST_CHAPTER)
localStorage.setItem('book-editor.seenVersion', __APP_VERSION__)

// The bridge first, then the interface that uses it.
await import('../../../src/preload/index')
await import('../../../src/renderer/src/main')
