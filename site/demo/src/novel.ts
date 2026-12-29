/** The book of the demo: the files of a small project, put into memory. */
import type { WritingLog } from '@shared/stats-types'
import { promises as fs } from './shims/fs'
import files from './novel.json'

export const DEMO_PATH = '/documents/My Books.bookproj'
export const FIRST_CHAPTER = 'ch1'

/** Five weeks of writing up to today, for the statistics window. */
function writingDays(): WritingLog['days'] {
  const days: WritingLog['days'] = {}
  let seed = 7
  const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let ago = 34; ago >= 1; ago--) {
    if (ago > 5 && random() < 0.25) continue
    const date = new Date()
    date.setDate(date.getDate() - ago)
    const two = (n: number): string => String(n).padStart(2, '0')
    const added = Math.round(120 + random() * 450)
    days[`${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`] = {
      added,
      removed: Math.round(added * (0.1 + random() * 0.25)),
      minutes: Math.round(20 + random() * 50)
    }
  }
  return days
}

export async function writeNovel(): Promise<void> {
  for (const dir of ['content', 'notes', 'canvases']) await fs.mkdir(`${DEMO_PATH}/${dir}`, { recursive: true })
  for (const [name, content] of Object.entries(files)) {
    await fs.writeFile(`${DEMO_PATH}/${name}`, JSON.stringify(content))
  }
  await fs.writeFile(`${DEMO_PATH}/stats.json`, JSON.stringify({ version: 1, days: writingDays() }))
}
