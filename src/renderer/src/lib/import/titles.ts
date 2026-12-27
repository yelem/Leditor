/** A title on several lines as one: "Глава 1", "Начало" become "Глава 1. Начало". */
export function joinTitle(lines: string[]): string {
  return lines
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .reduce((all, line) => (all ? `${all}${/[.!?:;,…—–-]$/.test(all) ? ' ' : '. '}${line}` : line), '')
}

/** For comparing titles: letters and digits only. */
export const plainTitle = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
