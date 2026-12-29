/** The strip above the program: what this page is, and that it keeps nothing. */
import { IpcChannels } from '@shared/ipc-contract'
import type { UiLanguage } from '@shared/settings-types'
import { getSettings } from '../../../src/main/services/settings'
import { whenUsed } from './shims/electron'
import './bar.css'

const DOWNLOAD = 'https://github.com/yelem/Leditor/releases/latest'

const WORDS: Record<UiLanguage, { note: string; reset: string; download: string }> = {
  en: { note: 'This is a demo. Your changes disappear when you close the page.', reset: 'Start over', download: 'Download Leditor' },
  de: { note: 'Das ist eine Demo. Änderungen gehen beim Schließen der Seite verloren.', reset: 'Neu beginnen', download: 'Leditor herunterladen' },
  es: { note: 'Esto es una demo. Los cambios se pierden al cerrar la página.', reset: 'Empezar de nuevo', download: 'Descargar Leditor' },
  fr: { note: 'Ceci est une démo. Vos modifications disparaissent à la fermeture de la page.', reset: 'Recommencer', download: 'Télécharger Leditor' },
  it: { note: 'Questa è una demo. Le modifiche vanno perse quando chiudi la pagina.', reset: 'Ricomincia', download: 'Scarica Leditor' },
  ja: { note: 'これはデモ版です。変更内容はページを閉じると消えます。', reset: '最初からやり直す', download: 'Leditorをダウンロード' },
  pl: { note: 'To jest demo. Zmiany znikną po zamknięciu strony.', reset: 'Zacznij od nowa', download: 'Pobierz Leditor' },
  pt: { note: 'Esta é uma demonstração. As alterações se perdem ao fechar a página.', reset: 'Recomeçar', download: 'Baixar o Leditor' },
  ru: { note: 'Это демо. Изменения исчезнут, когда вы закроете страницу.', reset: 'Начать заново', download: 'Скачать Leditor' },
  uk: { note: 'Це демо. Зміни зникнуть, коли ви закриєте сторінку.', reset: 'Почати спочатку', download: 'Завантажити Leditor' },
  zh: { note: '这是演示版，关闭页面后所做的更改会丢失。', reset: '重新开始', download: '下载 Leditor' }
}

export async function showBar(): Promise<void> {
  // The page around tells it itself (site/home).
  const framed = new URLSearchParams(location.search).has('framed')
  const bar = document.createElement('div')
  bar.className = 'demo-bar'
  const note = document.createElement('span')
  const reset = document.createElement('button')
  reset.type = 'button'
  reset.onclick = () => location.reload()
  const download = document.createElement('a')
  download.href = DOWNLOAD
  download.target = '_blank'
  download.rel = 'noopener'
  bar.append(note, reset, download)
  if (!framed) document.body.prepend(bar)

  const speak = async (): Promise<void> => {
    const { language } = await getSettings()
    const words = WORDS[language]
    document.documentElement.lang = language
    note.textContent = words.note
    reset.textContent = words.reset
    download.textContent = words.download
  }
  await speak()
  whenUsed(IpcChannels.settingsSet, () => void speak())

  // The page around asks before it loads the demo again.
  whenUsed(IpcChannels.documentSave, () => (document.documentElement.dataset.touched = ''))

  // Playing with the sample is not worth a question; a book of one's own is.
  whenUsed(IpcChannels.projectImport, () =>
    window.addEventListener('beforeunload', (e) => e.preventDefault())
  )
}
