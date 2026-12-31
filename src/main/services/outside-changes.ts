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

/** null: there was no such file. */
const known = new Map<string, Known | null>()

/** null when there is no such file, undefined when it cannot be told. */
async function look(file: string): Promise<Known | null | undefined> {
  try {
    const { mtimeMs, size } = await fs.stat(file)
    return { mtimeMs, size, hash: createHash('sha256').update(await fs.readFile(file)).digest('hex') }
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : undefined
  }
}

/** The file is about to be read. What was read or written before stays: the open text is from then. */
export async function noteRead(file: string): Promise<void> {
  if (known.has(file)) return
  const now = await look(file)
  if (now !== undefined) known.set(file, now)
}

/** The program itself wrote or deleted this file by another way. */
export const forgetFile = (file: string): void => void known.delete(file)

/** The files of a project were replaced by the program itself. */
export function forgetFiles(projectPath: string): void {
  for (const file of [...known.keys()]) if (file.startsWith(join(projectPath, '/'))) known.delete(file)
}

async function changed(file: string): Promise<boolean> {
  const was = known.get(file)
  if (was === undefined) return false
  const stat = await fs.stat(file).catch(() => null)
  if (!stat) return false
  // It was not there: whatever is there now is another program's.
  if (was === null) return true
  if (stat.mtimeMs === was.mtimeMs && stat.size === was.size) return false
  // Only touched, as cloud clients do, is not changed.
  const now = await look(file)
  return !!now && now.hash !== was.hash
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
  if (now !== undefined) known.set(file, now)
  else known.delete(file)
  return other
}
