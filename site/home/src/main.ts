/** The page: the program itself, live, a guide below it and the downloads. */
import './fonts'
import tour from './shots/tour.webp'

const $ = <T extends HTMLElement>(selector: string): T => document.querySelector(selector) as T
const screen = $('#screen')
const app = $('#app')

// --- The program ---

/** The program needs room: on a small screen a picture of it is shown. */
const roomy = matchMedia('(min-width: 900px) and (min-height: 480px)')
/** The wheel belongs to the program only after a click inside it. */
let inUse = false

function setInUse(on: boolean): void {
  inUse = on
}

function showProgram(): void {
  setInUse(false)
  if (!roomy.matches) {
    setFull(false)
    const picture = new Image()
    picture.src = tour
    picture.alt = 'The Leditor window with a chapter open'
    const note = document.createElement('p')
    note.className = 'window__note'
    note.textContent = 'On a computer the program itself runs here, and you can try it.'
    screen.replaceChildren(picture, note)
    return
  }
  const frame = document.createElement('iframe')
  frame.title = 'Leditor'
  frame.src = './demo/index.html?framed&lang=en'
  frame.addEventListener('load', () => {
    const inside = frame.contentWindow
    if (!inside) return
    // Shown whole: no empty grey sheet while the book opens.
    const appear = (): void => {
      if (inside.document.querySelector('.ProseMirror')) {
        // In a narrow window the notes start closed, or the page has no room.
        if (frame.clientWidth < 1060) [...inside.document.querySelectorAll<HTMLElement>('.toolbar__icon-toggle')].at(-1)?.click()
        frame.classList.add('is-ready')
      } else if (frame.isConnected) setTimeout(appear, 50)
    }
    appear()
    inside.addEventListener('pointerdown', () => setInUse(true), true)
    inside.addEventListener(
      'wheel',
      (e) => {
        if (inUse || e.ctrlKey || app.classList.contains('is-full')) return
        e.preventDefault()
        e.stopPropagation()
        const line = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 40 : 1
        scrollBy({ top: e.deltaY * line, behavior: 'instant' })
      },
      { capture: true, passive: false }
    )
  })
  screen.replaceChildren(frame)
}

/** Something was written in the demo, and loading it again would lose that. */
const touched = (): boolean =>
  screen.querySelector('iframe')?.contentDocument?.documentElement.dataset.touched !== undefined

function setFull(on: boolean): void {
  app.classList.toggle('is-full', on)
  document.documentElement.classList.toggle('has-full', on)
  const button = $('#full')
  button.textContent = on ? 'Back to the page' : 'Full window'
  button.setAttribute('aria-pressed', String(on))
}

document.addEventListener('pointerdown', (e) => {
  if (!app.contains(e.target as Node)) setInUse(false)
})
$('#again').onclick = () => {
  if (!touched() || confirm('Load the sample book again? What you changed will be gone.')) showProgram()
}
$('#full').onclick = () => setFull(!app.classList.contains('is-full'))
roomy.addEventListener('change', () => {
  if (!touched()) showProgram()
})

// --- Downloads ---

for (const link of document.querySelectorAll<HTMLAnchorElement>('[data-file]')) {
  link.href = `https://github.com/yelem/Leditor/releases/download/v${__APP_VERSION__}/leditor-${__APP_VERSION__}${link.dataset.file}`
}

const agent = navigator.userAgent
const system = /Android|iPhone|iPad/.test(agent)
  ? ''
  : /Windows/.test(agent) ? 'windows' : /Mac/.test(agent) ? 'mac' : /Linux/.test(agent) ? 'linux' : ''
// On a Mac the program listens to the Command key.
if (system === 'mac') {
  const signs: Record<string, string> = { Ctrl: '⌘', Shift: '⇧' }
  for (const key of document.querySelectorAll('kbd')) key.textContent = signs[key.textContent ?? ''] ?? key.textContent
}
const mine = document.querySelector<HTMLElement>(`[data-system="${system}"]`)
if (mine) {
  const get = $<HTMLAnchorElement>('#get')
  get.textContent = `Download for ${mine.querySelector('h3')?.textContent}`
  // Linux has two files: the choice is explained below.
  if (system !== 'linux') get.href = mine.querySelector<HTMLAnchorElement>('[data-file]')!.href
  $('#systems').prepend(mine)
}

// --- Films: YouTube is asked for only after a click ---

for (const section of document.querySelectorAll<HTMLElement>('.film')) {
  // data-file: a film beside the page, to look at the section before the film is on YouTube.
  const { youtube, file } = section.dataset
  if (!youtube && !file) continue
  section.hidden = false
  const button = section.querySelector<HTMLButtonElement>('.player')!
  button.onclick = () => {
    const player = document.createElement('div')
    player.className = 'player'
    if (youtube) {
      const frame = document.createElement('iframe')
      frame.src = `https://www.youtube-nocookie.com/embed/${youtube}?autoplay=1&rel=0`
      frame.title = button.getAttribute('aria-label') ?? ''
      frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'
      frame.referrerPolicy = 'strict-origin-when-cross-origin'
      player.append(frame)
    } else {
      const video = document.createElement('video')
      Object.assign(video, { src: file, controls: true, autoplay: true })
      player.append(video)
    }
    button.replaceWith(player)
  }
}

// --- The guide: the topic being read is marked in the list ---

const topics = new Map(
  [...document.querySelectorAll<HTMLAnchorElement>('.topics a')].map((a) => [a.hash.slice(1), a])
)
const watch = new IntersectionObserver(
  (entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue
      for (const [id, a] of topics) {
        if (id === target.id) a.setAttribute('aria-current', 'true')
        else a.removeAttribute('aria-current')
      }
    }
  },
  { rootMargin: '-25% 0px -70% 0px' }
)
for (const id of topics.keys()) watch.observe($(`#${id}`))

showProgram()
