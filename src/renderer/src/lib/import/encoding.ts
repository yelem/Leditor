/**
 * Which encoding a text file is in. Old texts come in
 * a dozen of them, and a file does not say which.
 */

export const TEXT_ENCODINGS = [
  'utf-8',
  'utf-16le',
  'utf-16be',
  'windows-1251',
  'koi8-u',
  'ibm866',
  'x-mac-cyrillic',
  'windows-1252',
  'windows-1250',
  'windows-1253',
  'windows-1254',
  'gb18030',
  'shift_jis',
  'euc-kr'
] as const
export type TextEncodingName = (typeof TEXT_ENCODINGS)[number]

const CYRILLIC: TextEncodingName[] = ['windows-1251', 'koi8-u', 'ibm866', 'x-mac-cyrillic']

function isUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return true
  } catch {
    return false
  }
}

/** The most frequent letters of Russian and Ukrainian prose. */
const COMMON = new Set('оеаитнсрвлкмдпуіяыь')

/**
 * How much a decoding looks like prose: small letters after letters are good,
 * capitals inside a word and drawing symbols are bad.
 */
function cyrillicScore(text: string): number {
  let score = 0
  let prevLetter = false
  for (const ch of text) {
    const lower = /[а-яёіїєґ]/.test(ch)
    const upper = !lower && /[А-ЯЁІЇЄҐ]/.test(ch)
    if (lower) score += COMMON.has(ch) ? 2 : 1
    else if (upper) score += prevLetter ? -2 : 1
    else if (ch > '\u007f' && !/[«»„“”‘’—–…№\u00a0]/.test(ch)) score -= 3
    prevLetter = lower || upper
  }
  return score
}

/** The same for Greek, whose small letters have the same bytes as Cyrillic ones. */
function greekScore(text: string): number {
  let score = 0
  let prev = ''
  for (const ch of text) {
    const lower = /[α-ωά-ώ]/.test(ch)
    const upper = !lower && /[Α-ΩΆ-Ώ]/.test(ch)
    // This one stands only at the end of a word.
    if (lower && prev === 'ς') score -= 3
    if (lower) score += /[αοιετσνηυρ]/.test(ch) ? 2 : 1
    else if (upper) score += prev ? -2 : 1
    else if (ch > '\u007f' && !/[«»„“”‘’—–…·\u00a0]/.test(ch)) score -= 3
    prev = lower || upper ? ch : ''
  }
  return score
}

/** Letters beyond a to z, by language, and the encoding such texts were saved in. */
const LATIN: Array<[TextEncodingName, string]> = [
  ['windows-1252', 'äöüß'],
  ['windows-1252', 'àâæçéèêëîïôœùûüÿ'],
  ['windows-1252', 'áéíñóúü¿¡ªº'],
  ['windows-1252', 'áâãàçéêíóôõúüªº'],
  ['windows-1252', 'àèéìíîòóù'],
  ['windows-1252', 'åäöæøéü'],
  ['windows-1252', 'áðéíóúýþæö'],
  ['windows-1250', 'ąćęłńóśźż'],
  ['windows-1250', 'áčďéěíňóřšťúůýžäľĺŕôö'],
  ['windows-1250', 'čćđšž'],
  ['windows-1250', 'áéíóöőúüű'],
  ['windows-1250', 'ăâîşţ'],
  ['windows-1254', 'çğıöşüâîû']
]

/** Whichever turns the most of the bytes into the letters of one language. */
function latinEncoding(sample: Uint8Array): TextEncodingName {
  let best: TextEncodingName = 'windows-1252'
  let bestScore = 0
  for (const [encoding, letters] of LATIN) {
    const text = new TextDecoder(encoding).decode(sample).toLowerCase()
    let score = 0
    for (const ch of text) if (ch > '\u007f' && letters.includes(ch)) score++
    if (score > bestScore) {
      best = encoding
      bestScore = score
    }
  }
  return best
}

export function detectEncoding(bytes: Uint8Array): TextEncodingName {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8'

  const sample = bytes.subarray(0, 64 * 1024)
  // UTF-16 without a mark: the zero (or the high Cyrillic) byte is on one side.
  let even = 0
  let odd = 0
  for (let i = 0; i + 1 < sample.length; i += 2) {
    if (sample[i] === 0 || sample[i] === 4) even++
    if (sample[i + 1] === 0 || sample[i + 1] === 4) odd++
  }
  const pairs = sample.length / 2
  if (pairs > 4 && odd > pairs * 0.6 && even < pairs * 0.2) return 'utf-16le'
  if (pairs > 4 && even > pairs * 0.6 && odd < pairs * 0.2) return 'utf-16be'

  if (isUtf8(bytes)) return 'utf-8'

  // Accented letters stand among Latin ones; Cyrillic words are all high bytes.
  let high = 0
  let inRow = 0
  let plain = 0
  for (let i = 0; i < sample.length; i++) {
    if (sample[i] < 0x80) {
      if (/[a-z]/i.test(String.fromCharCode(sample[i]))) plain++
      continue
    }
    high++
    if (sample[i - 1] >= 0x80 || sample[i + 1] >= 0x80) inRow++
  }
  // In Polish or Czech two of them often meet, still with plain letters around.
  if (inRow < high * 0.5 || (inRow < high * 0.75 && plain > high * 2)) return latinEncoding(sample)
  let best: TextEncodingName = 'windows-1253'
  let bestScore = greekScore(new TextDecoder(best).decode(sample))
  for (const name of CYRILLIC) {
    const score = cyrillicScore(new TextDecoder(name).decode(sample))
    if (score > bestScore) {
      best = name
      bestScore = score
    }
  }
  return best
}

/** Text in a named encoding, unknown names read as UTF-8. */
export function decode(bytes: Uint8Array, encoding: string): string {
  try {
    return new TextDecoder(encoding).decode(bytes)
  } catch {
    return new TextDecoder('utf-8').decode(bytes)
  }
}

/** XML says its encoding itself (when it is right). */
export function decodeXml(bytes: Uint8Array): string {
  if (bytes[0] === 0xff || bytes[0] === 0xfe || bytes[0] === 0xef) return decode(bytes, detectEncoding(bytes))
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 300))
  const declared = /^\s*<\?xml[^>]*encoding\s*=\s*["']([\w.-]+)["']/i.exec(head)?.[1]
  if (!declared) return decode(bytes, detectEncoding(bytes))
  // Declared as UTF-8 but saved in another encoding is common.
  if (/^utf-?8$/i.test(declared) && !isUtf8(bytes)) return decode(bytes, detectEncoding(bytes))
  if (/^utf-?16/i.test(declared)) return decode(bytes, detectEncoding(bytes))
  return decode(bytes, declared)
}

/** A page says its encoding in a meta tag. */
export function decodeHtml(bytes: Uint8Array): string {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048))
  const declared = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1]
  const bom = bytes[0] === 0xff || bytes[0] === 0xfe || bytes[0] === 0xef
  if (!declared || bom || (/^utf-?8$/i.test(declared) && !isUtf8(bytes))) return decodeXml(bytes)
  return decode(bytes, declared)
}
