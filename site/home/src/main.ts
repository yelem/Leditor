/**
 * The page is a desk: the program itself, live, in a window that can be moved,
 * and a dock with the download, the source and the way to say thanks.
 */
import film from '../../../docs/images/demo-film.webp'
import { frontWindow, setUpWindow } from './windows'
import { WORDS, firstLanguage, type Language, type Words } from './words'

const $ = <T extends HTMLElement>(selector: string): T => document.querySelector(selector) as T
const screen = $('#screen')
/** The program needs room: on a small screen a film of it is shown. */
const roomy = matchMedia('(min-width: 900px) and (min-height: 560px)')

let language: Language = firstLanguage()
let words: Words = WORDS[language]

// --- The program ---

function showProgram(): void {
  if (!roomy.matches) {
    const picture = new Image()
    picture.src = film
    picture.alt = words.preview
    screen.replaceChildren(picture)
    return
  }
  const frame = document.createElement('iframe')
  frame.title = words.demoTitle
  frame.src = `./demo/index.html?framed&lang=${language}`
  screen.replaceChildren(frame)
}

/** Something was written in the demo, and loading it again would lose that. */
const touched = (): boolean =>
  screen.querySelector('iframe')?.contentDocument?.documentElement.dataset.touched !== undefined

$('#again').onclick = () => {
  if (!touched() || confirm(words.againAsk)) showProgram()
}
roomy.addEventListener('change', () => {
  if (!touched()) showProgram()
})

// --- Downloads ---

const release = (file: string): string =>
  `https://github.com/yelem/Leditor/releases/download/v${__APP_VERSION__}/leditor-${__APP_VERSION__}${file}`

const FILES = [
  { system: 'windows', name: 'Windows', about: 'windows', file: '-setup.exe' },
  { system: 'mac', name: 'macOS', about: 'mac', file: '.dmg' },
  { system: 'linux', name: 'Linux', about: 'appimage', file: '-x86_64.AppImage' },
  { system: 'linux', name: 'Linux', about: 'deb', file: '-amd64.deb' }
] as const

function visitorSystem(): string {
  const agent = navigator.userAgent
  if (/Android|iPhone|iPad/.test(agent)) return ''
  return /Windows/.test(agent) ? 'windows' : /Mac/.test(agent) ? 'mac' : /Linux/.test(agent) ? 'linux' : ''
}

function showFiles(): void {
  const mine = visitorSystem()
  // The visitor's own system first.
  const files = [...FILES].sort((a, b) => Number(b.system === mine) - Number(a.system === mine))
  $('#files').replaceChildren(
    ...files.map(({ system, name, about, file }) => {
      const link = document.createElement('a')
      link.href = release(file)
      link.classList.toggle('is-mine', system === mine)
      const title = document.createElement('strong')
      title.textContent = name
      const note = document.createElement('span')
      note.textContent = words[about]
      link.append(title, note)
      const item = document.createElement('li')
      item.append(link)
      return item
    })
  )
}

// --- Language ---

function speak(next: Language): void {
  language = next
  words = WORDS[next]
  document.documentElement.lang = next
  document.title = `Leditor. ${words.tagline}`
  for (const el of document.querySelectorAll<HTMLElement>('[data-t]')) el.textContent = words[el.dataset.t as keyof Words]
  for (const el of document.querySelectorAll<HTMLElement>('[data-label]')) {
    const label = words[el.dataset.label as keyof Words]
    el.setAttribute('aria-label', label)
    if (el instanceof HTMLButtonElement) el.title = label
  }
  showFiles()
}

const picker = $<HTMLSelectElement>('#lang')
picker.value = language
picker.onchange = () => {
  speak(picker.value as Language)
  if (!touched()) showProgram()
}

// --- Start ---

speak(language)
for (const win of document.querySelectorAll<HTMLElement>('.win')) setUpWindow(win)
for (const button of document.querySelectorAll<HTMLElement>('[data-open]')) {
  button.onclick = () => frontWindow($(`#${button.dataset.open}`))
}
showProgram()
