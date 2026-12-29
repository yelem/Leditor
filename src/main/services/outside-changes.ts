/**
 * Project files changed by something else while they are open here: a cloud
 * client bringing the text from another computer, a second copy of the app.
 *
 * The program remembers what it last read or wrote. A file that is no longer
 * that is copied to the backups before it is written over.
 */

import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

interface Known {
  mtimeMs: number
  size: number
  hash: string
}

const known = new Map<string, Known>()

async function look(file: string): Promise<Known | null> {
  try {
    const { mtimeMs, size } = await fs.stat(file)
    return { mtimeMs, size, hash: createHash('sha256').update(await fs.readFile(file)).digest('hex') }
  } catch {
    return null
  }
}

/** The file is about to be read. What was read or written before stays: the open text is from then. */
export async function noteRead(file: string): Promise<void> {
  if (known.has(file)) return
  const now = await look(file)
  if (now) known.set(file, now)
}

/** The files of a project were replaced by the program itself. */
export function forgetFiles(projectPath: string): void {
  for (const file of [...known.keys()]) if (file.startsWith(join(projectPath, '/'))) known.delete(file)
}

async function changed(file: string): Promise<boolean> {
  const was = known.get(file)
  if (!was) return false
  const stat = await fs.stat(file).catch(() => null)
  if (!stat || (stat.mtimeMs === was.mtimeMs && stat.size === was.size)) return false
  // Only touched, as cloud clients do, is not changed.
  const now = await look(file)
  return now !== null && now.hash !== was.hash
}

/**
 * Write a file that is open here. `keep` copies the project first when the
 * file on the disk is not the one known here. True when it did.
 */
export async function writeOver(file: string, keep: () => Promise<unknown>, write: () => Promise<void>): Promise<boolean> {
  const other = await changed(file)
  if (other) {
    // No room or no access for a backup: at least beside the file.
    await keep().catch(() => fs.copyFile(file, `${file}.${Date.now()}.other`))
  }
  await write()
  const now = await look(file)
  if (now) known.set(file, now)
  else known.delete(file)
  return other
}
