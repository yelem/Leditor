/**
 * Whether the projects of the start screen are still there.
 *
 * A network disk that is off answers after twenty seconds or more, and Node has
 * four threads for all its files: asked for in a row, such disks would leave
 * the program unable to open or save anything. So they are asked one after
 * another, briefly, and a disk that has not answered is not asked again.
 */

import { promises as fs } from 'node:fs'
import { dirname, join, parse } from 'node:path'
import { MANIFEST_FILENAME } from '@shared/project-types'
import type { Reachable } from '@shared/ipc-contract'

const PATIENCE_MS = 1500
/** Disks with a question still unanswered. */
const silent = new Set<string>()

const isThere = (path: string): Promise<boolean> =>
  fs.access(path).then(
    () => true,
    () => false
  )

async function look(projectPath: string): Promise<Reachable> {
  if (await isThere(join(projectPath, MANIFEST_FILENAME))) return 'here'
  // Its folder is there and the project is not: deleted, or moved.
  return (await isThere(dirname(projectPath))) ? 'gone' : 'away'
}

async function check(projectPath: string): Promise<Reachable> {
  // A computer on the network is only asked when the project is opened.
  if (/^[\\/]{2}/.test(projectPath)) return 'unknown'
  const { root } = parse(projectPath)
  if (silent.has(root)) return 'unknown'
  silent.add(root)
  const answer = look(projectPath).finally(() => silent.delete(root))
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<Reachable>((resolve) => {
    timer = setTimeout(() => resolve('unknown'), PATIENCE_MS)
  })
  return Promise.race([answer, late]).finally(() => clearTimeout(timer))
}

let last: Promise<unknown> = Promise.resolve()

export function projectsReachable(paths: unknown): Promise<Reachable[]> {
  const list = Array.isArray(paths) ? paths.slice(0, 100) : []
  const run = last.then(async () => {
    const found: Reachable[] = []
    for (const path of list) found.push(typeof path === 'string' ? await check(path) : 'gone')
    return found
  })
  last = run
  return run
}
