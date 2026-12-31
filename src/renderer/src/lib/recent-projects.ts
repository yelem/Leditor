/**
 * Projects opened before, the latest first, for the start screen and the
 * "Project" menu. Only paths are kept: forgetting one does not touch its files.
 */

export interface RecentProject {
  path: string
  title: string
  /** When it was last opened, ms; 0: before the program kept count. */
  openedAt: number
}

export const MAX_RECENT = 10

const RECENT_KEY = 'book-editor.recentProjects'
/** What earlier versions left behind for every project they opened. */
const OLD_KEYS = /^book-editor\.(?:lastDoc|panes):(.+)$/

/** Windows tells no case in a path, and one folder may be written both ways. */
const same = (a: string, b: string): boolean =>
  a === b || (/^([a-z]:|\\\\)/i.test(a) && a.toLowerCase() === b.toLowerCase())

export const without = (list: RecentProject[], path: string): RecentProject[] => list.filter((p) => !same(p.path, path))

/** The list with this project at the top. */
export const withOpened = (list: RecentProject[], project: RecentProject): RecentProject[] =>
  [project, ...without(list, project.path)].slice(0, MAX_RECENT)

/** The list with these at its end, except those that are in it. */
export const withOlder = (list: RecentProject[], older: RecentProject[]): RecentProject[] =>
  [...list, ...older.filter((o) => !list.some((p) => same(p.path, o.path)))].slice(0, MAX_RECENT)

/** The stored list, without what is not an entry. */
export function parseRecent(raw: unknown): RecentProject[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter(
      (p): p is RecentProject =>
        typeof p?.path === 'string' && p.path !== '' && typeof p.title === 'string' && Number.isFinite(p.openedAt)
    )
    .map(({ path, title, openedAt }) => ({ path, title, openedAt }))
    .slice(0, MAX_RECENT)
}

/** The name of a project folder and the folder it is in. */
export function splitPath(path: string): { name: string; folder: string } {
  const [, folder = '', last = path] = /^(.*?)[\\/]?([^\\/]+)[\\/]*$/.exec(path) ?? []
  return { name: last.replace(/\.bookproj$/i, ''), folder: /^[a-z]:$/i.test(folder) ? `${folder}\\` : folder || '/' }
}

export function readRecent(): RecentProject[] {
  try {
    return parseRecent(JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]'))
  } catch {
    return []
  }
}

export const writeRecent = (list: RecentProject[]): void => localStorage.setItem(RECENT_KEY, JSON.stringify(list))

/** Projects opened in versions that kept no list; none once there is one. */
export function openedBefore(): RecentProject[] {
  if (localStorage.getItem(RECENT_KEY) !== null) return []
  const paths = new Set(Object.keys(localStorage).flatMap((key) => OLD_KEYS.exec(key)?.[1] ?? []))
  return [...paths].map((path) => ({ path, title: splitPath(path).name, openedAt: 0 }))
}
