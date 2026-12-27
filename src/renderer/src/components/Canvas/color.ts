/** Hue 0..360, saturation and value 0..1. */
export interface Hsv {
  h: number
  s: number
  v: number
}

/** "#abc", "aabbcc" and "#AABBCC" as "#aabbcc"; null for anything else. */
export function parseHex(text: string): `#${string}` | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim())
  if (!m) return null
  const hex = m[1].toLowerCase()
  return `#${hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex}`
}

/** Whether black is read on a color better than white (by WCAG contrast). */
export function isLight(hex: string): boolean {
  const n = parseInt((parseHex(hex) ?? '#000000').slice(1), 16)
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((c) => {
    const v = c / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179
}

export function hexToHsv(hex: string): Hsv {
  const n = parseInt((parseHex(hex) ?? '#000000').slice(1), 16)
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((c) => c / 255)
  const max = Math.max(r, g, b)
  const d = max - Math.min(r, g, b)
  const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { h: h * 60, s: max === 0 ? 0 : d / max, v: max }
}

export function hsvToHex({ h, s, v }: Hsv): `#${string}` {
  const f = (n: number): string => {
    const k = (n + h / 60) % 6
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255).toString(16).padStart(2, '0')
  }
  return `#${f(5)}${f(3)}${f(1)}`
}

const KEY = 'book-editor.canvasColors'
const MAX_RECENT = 5

/** Colors of one's own that were used last. */
export function recentColors(): Array<`#${string}`> {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(list)) return []
    return list.flatMap((c) => (typeof c === 'string' ? (parseHex(c) ?? []) : [])).slice(0, MAX_RECENT)
  } catch {
    return []
  }
}

export function rememberColor(color: string): void {
  const hex = parseHex(color)
  if (!hex) return
  try {
    localStorage.setItem(KEY, JSON.stringify([hex, ...recentColors().filter((c) => c !== hex)].slice(0, MAX_RECENT)))
  } catch {
    /* storage unavailable: they are not remembered */
  }
}
