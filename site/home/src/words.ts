export type Language = 'en' | 'uk' | 'ru'

const en = {
  tagline: 'A free program for writing books',
  language: 'Language',
  links: 'Links',
  close: 'Close',
  maximize: 'Full size',
  demoNote: 'Try it right here. Nothing is saved.',
  again: 'Start over',
  againAsk: 'Start over? Your changes in the demo will be lost.',
  demoTitle: 'Leditor demo',
  preview: 'Leditor at work: writing, notes and a story map',
  download: 'Download',
  support: 'Support',
  windows: 'Windows 10 or later',
  mac: 'Apple silicon and Intel',
  appimage: 'Any distribution (AppImage)',
  deb: 'Debian, Ubuntu (.deb)',
  unsigned: 'Windows or macOS may warn you about an unknown developer: the program is not signed yet.'
}

export type Words = typeof en

const uk: Words = {
  tagline: 'Безкоштовна програма для написання книжок',
  language: 'Мова',
  links: 'Посилання',
  close: 'Закрити',
  maximize: 'На весь екран',
  demoNote: 'Спробуйте просто тут. Нічого не зберігається.',
  again: 'Почати спочатку',
  againAsk: 'Почати спочатку? Зміни в демо зникнуть.',
  demoTitle: 'Демо Leditor',
  preview: 'Leditor у роботі: текст, нотатки й карта сюжету',
  download: 'Завантажити',
  support: 'Підтримати',
  windows: 'Windows 10 або новіша',
  mac: 'Apple silicon та Intel',
  appimage: 'Будь-який дистрибутив (AppImage)',
  deb: 'Debian, Ubuntu (.deb)',
  unsigned: 'Windows або macOS може попередити про невідомого розробника: програма поки що без цифрового підпису.'
}

const ru: Words = {
  tagline: 'Бесплатная программа для написания книг',
  language: 'Язык',
  links: 'Ссылки',
  close: 'Закрыть',
  maximize: 'На весь экран',
  demoNote: 'Попробуйте прямо здесь. Ничего не сохраняется.',
  again: 'Начать заново',
  againAsk: 'Начать заново? Изменения в демо пропадут.',
  demoTitle: 'Демо Leditor',
  preview: 'Leditor в работе: текст, заметки и карта сюжета',
  download: 'Скачать',
  support: 'Поддержать',
  windows: 'Windows 10 или новее',
  mac: 'Apple silicon и Intel',
  appimage: 'Любой дистрибутив (AppImage)',
  deb: 'Debian, Ubuntu (.deb)',
  unsigned: 'Windows или macOS может предупредить о неизвестном разработчике: у программы пока нет цифровой подписи.'
}

export const WORDS: Record<Language, Words> = { en, uk, ru }

/** ?lang=uk, else what the browser prefers. */
export function firstLanguage(): Language {
  const asked = new URLSearchParams(location.search).get('lang')
  for (const tag of [asked, ...navigator.languages]) {
    const code = tag?.slice(0, 2).toLowerCase()
    if (code === 'en' || code === 'uk' || code === 'ru') return code
  }
  return 'en'
}
