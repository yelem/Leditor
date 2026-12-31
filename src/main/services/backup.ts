/**
 * Backup service.
 *
 * A copy (snapshot) is a folder named by its time that holds project.json and
 * everything the user writes: chapters, notes, canvases, story cards, the
 * assistant's instructions, and the pictures. meta.json is written last and
 * lists the files with their hashes: without it the copy was cut off and is
 * not offered.
 *
 * Copies are kept in the project (or the folder chosen in the settings) and, if
 * it is the project, also in the program's own folder: a deleted or damaged
 * project folder takes the copies inside it along. The same copy has the same
 * name in both.
 */

import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import {
  type DocumentContent,
  type TreeNode,
  BACKUPS_DIRNAME,
  CANVASES_DIRNAME,
  CARDS_FILENAME,
  CHAT_CONTEXT_FILENAME,
  CONTENT_DIRNAME,
  IMAGES_DIRNAME,
  MANIFEST_FILENAME,
  NOTES_DIRNAME,
  PROJECT_EXTENSION
} from '@shared/project-types'
import type { BackupInfo, BackupReason, ChapterVersion, RestoreResult } from '@shared/backup-types'
import { countDocument } from '@shared/document-text'
import { collectDocumentIds } from '../domain/project-model'
import { atomicWriteJson, documentFilePath, move, pathExists, readManifest } from './storage'
import { tMain } from '../i18n'

/** The folders a project's copies are in: the first is the main one. */
export type BackupPlaces = string[]

/** A folder for the copies of one project among those of others. */
function projectFolder(root: string, projectPath: string): string {
  const base = projectTitle(projectPath).replace(/[\\/:*?"<>|]+/g, '_') || 'project'
  // Projects of the same name in different places do not mix.
  const hash = createHash('sha1').update(projectPath).digest('hex').slice(0, 8)
  return join(root, `${base}-${hash}`)
}

const projectTitle = (projectPath: string): string =>
  basename(projectPath).replace(new RegExp(`\\${PROJECT_EXTENSION}$`, 'i'), '')

/**
 * Where the copies of a project go. `customLocation`: the folder chosen in the
 * settings, '' for the project itself; `spareRoot`: the program's own folder,
 * null when copies outside the project are turned off.
 */
export function backupPlaces(
  projectPath: string,
  customLocation: string,
  spareRoot: string | null
): BackupPlaces {
  if (customLocation) return [projectFolder(customLocation, projectPath)]
  const inside = join(projectPath, BACKUPS_DIRNAME)
  return spareRoot ? [inside, projectFolder(spareRoot, projectPath)] : [inside]
}

/**
 * Shape of a snapshot folder name, as timestampId() below writes it
 * (plus the numeric suffix used when two land in the same millisecond).
 * The id arrives from the renderer and is joined onto a path that is then
 * removed recursively, so anything else (above all `..`) is refused.
 */
const BACKUP_ID_PATTERN = /^\d{8}-\d{6}-\d{3}(?:-\d+)?$/

function safeBackupId(id: string): string {
  if (typeof id !== 'string' || !BACKUP_ID_PATTERN.test(id)) {
    throw new Error(tMain('main.errBadBackupId', { id: JSON.stringify(id).slice(0, 80) }))
  }
  return id
}

/**
 * A leftover from an interrupted atomic write: `.<name>.<uuid>.tmp` next to
 * the real file (see atomicWriteJson). Not project data.
 */
const isWriteLeftover = (name: string): boolean => name.startsWith('.') && name.endsWith('.tmp')

/** Sortable timestamp for the folder name: 20260624-163012-345. */
function timestampId(date: Date): string {
  const p = (n: number, w = 2): string => String(n).padStart(w, '0')
  return (
    `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}` +
    `-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}` +
    `-${p(date.getMilliseconds(), 3)}`
  )
}

/** What is written: these folders, and these files beside them. */
const WRITTEN_DIRS = [CONTENT_DIRNAME, NOTES_DIRNAME, CANVASES_DIRNAME]
const WRITTEN_FILES = [CARDS_FILENAME, CHAT_CONTEXT_FILENAME, MANIFEST_FILENAME]

interface SnapshotMeta {
  createdAt: string
  reason: BackupReason
  documentCount: number
  /** Hash of every written file, by its path in the copy. Not in copies made before 1.0.50. */
  files?: Record<string, string>
}

const errorCode = (error: unknown): string | undefined => (error as NodeJS.ErrnoException)?.code

/** Names in a folder; none when there is no such folder. */
async function namesIn(dir: string): Promise<string[]> {
  try {
    return (await fs.readdir(dir)).filter((name) => !isWriteLeftover(name))
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return []
    throw error
  }
}

/** The written files of a project or of a copy, as paths with `/`. */
async function writtenFiles(root: string): Promise<string[]> {
  const files: string[] = []
  for (const dir of WRITTEN_DIRS) {
    for (const name of await namesIn(join(root, dir))) files.push(`${dir}/${name}`)
  }
  for (const name of WRITTEN_FILES) if (await pathExists(join(root, name))) files.push(name)
  return files
}

/**
 * Hash of a file's content. The time of the last change in project.json is left
 * out: it alone does not make the project another one.
 */
function hashOf(file: string, data: Uint8Array): string {
  let content: Uint8Array | string = data
  if (file === MANIFEST_FILENAME) {
    try {
      content = JSON.stringify({ ...JSON.parse(new TextDecoder().decode(data)), updatedAt: '' })
    } catch {
      /* damaged: as it is */
    }
  }
  return createHash('sha256').update(content).digest('hex')
}

/** A file deleted since the folder was listed is no error; a folder is not ours. */
async function readIfThere(path: string): Promise<Uint8Array | null> {
  try {
    return await fs.readFile(path)
  } catch (error) {
    if (['ENOENT', 'EISDIR'].includes(errorCode(error) ?? '')) return null
    throw error
  }
}

async function readMeta(dir: string): Promise<SnapshotMeta | null> {
  try {
    const meta = JSON.parse(await fs.readFile(join(dir, 'meta.json'), 'utf8')) as SnapshotMeta
    return meta && typeof meta === 'object' ? meta : null
  } catch {
    return null
  }
}

/** Finished copies in one place, newest first. */
async function copiesIn(place: string): Promise<(SnapshotMeta & { id: string })[]> {
  const names = await namesIn(place)
  const ids = names.filter((name) => BACKUP_ID_PATTERN.test(name)).sort().reverse()
  const metas = await Promise.all(ids.map((id) => readMeta(join(place, id))))
  return ids.flatMap((id, i) => (metas[i] ? [{ ...metas[i], id }] : []))
}

const sameFiles = (a: Record<string, string>, b: Record<string, string>): boolean => {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key])
}

/** Written to the disk itself, not only to its cache: later copies build on it. */
async function writeSynced(path: string, data: Uint8Array): Promise<void> {
  const handle = await fs.open(path, 'w')
  try {
    await handle.writeFile(data)
    await handle.sync()
  } finally {
    await handle.close()
  }
}

/** One file under two names; a copy where the disk cannot do that. */
async function linkOrCopy(from: string, to: string): Promise<void> {
  try {
    await fs.link(from, to)
  } catch {
    await fs.copyFile(from, to)
  }
}

/**
 * Pictures are never modified once written (the name is a hash of the bytes),
 * so copies share them with the project, or with each other on another disk.
 */
async function linkPictures(src: string, dest: string, earlier?: string): Promise<void> {
  const names = await namesIn(src)
  if (names.length === 0) return
  await fs.mkdir(dest, { recursive: true })
  const before = new Set(earlier ? await namesIn(earlier) : [])
  for (const name of names) {
    const to = join(dest, name)
    if (await pathExists(to)) continue
    await linkOrCopy(earlier && before.has(name) ? join(earlier, name) : join(src, name), to)
  }
}

/** Write one copy into one place. */
async function writeCopy(
  projectPath: string,
  place: string,
  id: string,
  about: Omit<SnapshotMeta, 'files'>,
  previous: (SnapshotMeta & { id: string }) | undefined
): Promise<void> {
  const dir = join(place, id)
  const before = previous && join(place, previous.id)
  await fs.mkdir(dir, { recursive: true })
  const files: Record<string, string> = {}
  for (const sub of WRITTEN_DIRS) await fs.mkdir(join(dir, sub), { recursive: true })
  for (const file of await writtenFiles(projectPath)) {
    const data = await readIfThere(join(projectPath, file))
    if (!data) continue
    const hash = hashOf(file, data)
    files[file] = hash
    // What did not change takes no room: the copies share the file. The size is
    // compared so that one cut short by the disk is not passed on.
    if (before && previous.files?.[file] === hash) {
      const kept = await fs.stat(join(before, file)).catch(() => null)
      if (kept?.size === data.length) {
        await linkOrCopy(join(before, file), join(dir, file))
        continue
      }
    }
    await writeSynced(join(dir, file), data)
  }
  await linkPictures(
    join(projectPath, IMAGES_DIRNAME),
    join(dir, IMAGES_DIRNAME),
    before && join(before, IMAGES_DIRNAME)
  )
  const meta: SnapshotMeta = { ...about, files }
  await atomicWriteJson(join(dir, 'meta.json'), meta)
}

const removeCopy = (dir: string): Promise<void> => fs.rm(dir, { recursive: true, force: true })

/**
 * Copy the project to all its places. A place whose newest copy already holds
 * the same is left alone, unless the user asked for the copy or a restore is
 * about to happen. Null when no copy was needed.
 */
export async function createSnapshot(
  projectPath: string,
  reason: BackupReason,
  places: BackupPlaces
): Promise<BackupInfo | null> {
  const asked = reason === 'manual' || reason === 'pre-restore' || reason === 'outside'
  const manifest = await readManifest(projectPath)
  const now = new Date()
  const about = {
    createdAt: now.toISOString(),
    reason,
    documentCount: collectDocumentIds(manifest.tree).length
  }
  const current: Record<string, string> = {}
  for (const file of asked ? [] : await writtenFiles(projectPath)) {
    const data = await readIfThere(join(projectPath, file))
    if (data) current[file] = hashOf(file, data)
  }

  let id = timestampId(now)
  for (let n = 1; ; n++) {
    // A place out of reach is told of below, once the others have their copy.
    const taken = await Promise.all(places.map((place) => pathExists(join(place, id)).catch(() => false)))
    if (!taken.includes(true)) break
    id = `${timestampId(now)}-${n}`
  }

  let made = false
  let failure: unknown = null
  for (const place of places) {
    // One place that fails must not leave the others without a copy.
    try {
      const copies = await copiesIn(place)
      const last = copies[0]
      if (!asked && last?.files && sameFiles(last.files, current)) continue
      await writeCopy(projectPath, place, id, about, copies.find((c) => c.files)).catch(async (error: unknown) => {
        // Half a copy only takes room, which may be what was missing.
        await removeCopy(join(place, id)).catch(() => undefined)
        throw error
      })
      made = true
      if (place !== join(projectPath, BACKUPS_DIRNAME)) {
        await atomicWriteJson(join(place, ORIGIN_FILENAME), { projectPath, title: manifest.title })
      }
      // Not while a restore is going on: it could take the very copy restored.
      if (reason !== 'pre-restore') await rotate(place)
    } catch (error) {
      failure ??= error
    }
  }
  if (failure) throw failure
  await sweepLeftovers(projectPath)
  return made ? { id, ...about } : null
}

/**
 * Delete interrupted-write leftovers from the project itself. Only those older
 * than an hour: a fresh one may belong to a write happening right now.
 */
async function sweepLeftovers(projectPath: string): Promise<void> {
  for (const sub of [...WRITTEN_DIRS, IMAGES_DIRNAME]) {
    const dir = join(projectPath, sub)
    for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
      if (!isWriteLeftover(name)) continue
      const file = join(dir, name)
      const stat = await fs.stat(file).catch(() => null)
      if (stat && Date.now() - stat.mtimeMs > HOUR) {
        await fs.rm(file, { force: true }).catch(() => undefined)
      }
    }
  }
}

const infoOf = ({ id, createdAt, reason, documentCount }: BackupInfo): BackupInfo => ({
  id,
  createdAt,
  reason,
  documentCount
})

/** The copies in all places, newest first; one that is in several is listed once. */
export async function listSnapshots(places: BackupPlaces): Promise<BackupInfo[]> {
  const all = new Map<string, BackupInfo>()
  for (const place of places) {
    // A place out of reach does not hide the copies in the other one.
    const copies = await copiesIn(place).catch((error: unknown) => {
      if (places.length === 1) throw error
      return []
    })
    for (const copy of copies) if (!all.has(copy.id)) all.set(copy.id, infoOf(copy))
  }
  return [...all.values()].sort((a, b) => (a.id < b.id ? 1 : -1))
}

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** This many newest copies stay however old they are, and of those made before a restore and the like. */
const ALWAYS_KEPT = 5
const DAYS_KEPT = 31
const WEEKS_KEPT = 52

/**
 * Which copies are no longer needed: all of the last 24 hours stay, then the
 * last of each day for a month and of each week for a year. A copy made by the
 * user is never one of them; one made before a restore or a replacement, or of
 * a file changed by another program, stays for a month.
 *
 * Only days and weeks that have copies count. By the calendar, a computer clock
 * set a year ahead would make every copy too old at once.
 */
export function outdatedCopies(copies: BackupInfo[], now: number): string[] {
  const outdated: string[] = []
  const days = new Set<number>()
  const weeks = new Set<number>()
  let apart = 0
  const automatic = copies.filter((c) => c.reason !== 'manual').sort((a, b) => (a.id < b.id ? 1 : -1))
  automatic.forEach((copy, i) => {
    const time = Date.parse(copy.createdAt)
    const age = now - time
    // An unreadable time, or one ahead of the clock, says nothing about age.
    if (i < ALWAYS_KEPT || !(age > DAY)) return
    if (copy.reason === 'pre-restore' || copy.reason === 'outside' || copy.reason === 'replace') {
      if (++apart > ALWAYS_KEPT && age > 30 * DAY) outdated.push(copy.id)
      return
    }
    const day = new Date(time)
    day.setHours(12, 0, 0, 0)
    const dayNumber = Math.floor(day.getTime() / DAY)
    // Day 0 was a Thursday: weeks begin on Monday.
    const weekNumber = Math.floor((dayNumber + 3) / 7)
    if (days.has(dayNumber)) outdated.push(copy.id)
    else if (days.size < DAYS_KEPT) days.add(dayNumber)
    else if (weeks.has(weekNumber) || weeks.size >= WEEKS_KEPT) outdated.push(copy.id)
    else weeks.add(weekNumber)
  })
  return outdated
}

/** Delete the copies no longer needed, and what is left of interrupted ones. */
async function rotate(place: string): Promise<void> {
  const all = await copiesIn(place)
  for (const id of outdatedCopies(all, Date.now())) await removeCopy(join(place, id))
  // Only those older than an hour: a fresh one may be a copy being written now.
  const complete = new Set(all.map((c) => c.id))
  for (const name of await namesIn(place)) {
    if (complete.has(name) || !BACKUP_ID_PATTERN.test(name)) continue
    const stat = await fs.stat(join(place, name)).catch(() => null)
    if (stat && Date.now() - stat.mtimeMs > HOUR) {
      await removeCopy(join(place, name))
    }
  }
}

/** Delete one copy, wherever it is. */
export async function deleteSnapshot(places: BackupPlaces, id: string): Promise<void> {
  safeBackupId(id)
  for (const place of places) await removeCopy(join(place, id))
}

/** The folder of a finished copy, from the first place that has it. */
async function findCopy(places: BackupPlaces, id: string): Promise<string> {
  safeBackupId(id)
  for (const place of places) {
    const dir = join(place, id)
    if ((await readMeta(dir)) && (await pathExists(join(dir, MANIFEST_FILENAME)))) return dir
  }
  throw new Error(tMain('main.errSnapshotMissing'))
}

/** A written file of a copy or a project; null when it is not there or is damaged. */
async function fileIn(dir: string, name: string, files?: Record<string, string>): Promise<Uint8Array | null> {
  try {
    const data = await fs.readFile(join(dir, name))
    if (files?.[name]) return files[name] === hashOf(name, data) ? data : null
    JSON.parse(new TextDecoder().decode(data))
    return data
  } catch {
    return null
  }
}

const chapterFile = (nodeId: string): string => `${CONTENT_DIRNAME}/${basename(documentFilePath('', nodeId))}`

/** A chapter of a copy; null when it is not there or is damaged. */
async function chapterIn(dir: string, nodeId: string, files?: Record<string, string>): Promise<Uint8Array | null> {
  const data = await fileIn(dir, chapterFile(nodeId), files)
  if (!data) return null
  const doc = JSON.parse(new TextDecoder().decode(data)) as DocumentContent | null
  return doc?.type === 'doc' ? data : null
}

/** Titles of the chapters and canvases of a tree, by id. */
function titlesOf(nodes: TreeNode[], titles = new Map<string, string>()): Map<string, string> {
  for (const node of nodes) {
    if (node.type !== 'folder') titles.set(node.id, node.title)
    titlesOf(node.children, titles)
  }
  return titles
}

/**
 * Put a copy together in an empty folder `dest`, everything checked. A file the
 * copy does not have whole is looked for in the other places and then taken
 * from `current` (the project as it is). Returns the titles of those.
 */
async function assemble(places: BackupPlaces, id: string, dest: string, current: string | null): Promise<string[]> {
  const first = await findCopy(places, id)
  const copies: { dir: string; files?: Record<string, string> }[] = []
  for (const dir of [first, ...places.map((place) => join(place, id)).filter((d) => d !== first)]) {
    const meta = await readMeta(dir)
    if (meta) copies.push({ dir, files: meta.files })
  }
  /** The first whole file of this name; false: only the present one, or none. */
  const take = async (name: string, read: typeof fileIn): Promise<boolean> => {
    let whole: Uint8Array | null = null
    for (const copy of copies) whole ??= await read(copy.dir, name, copy.files)
    const found = whole !== null
    whole ??= current ? await read(current, name) : null
    if (whole) await writeSynced(join(dest, name), whole)
    return found
  }
  // One place may have project.json damaged. In none whole: read, to tell why.
  let src = first
  for (const { dir, files } of [...copies].reverse()) if (await fileIn(dir, MANIFEST_FILENAME, files)) src = dir
  const manifest = await readManifest(src)
  const files = copies.find((c) => c.files)?.files

  const names = new Set([...Object.keys(files ?? {}), ...(await writtenFiles(src))])
  for (const sub of WRITTEN_DIRS) {
    // Made before there were notes or canvases: it says nothing about them.
    const says = files || sub === CONTENT_DIRNAME || [...names].some((name) => name.startsWith(`${sub}/`))
    if (says) await fs.mkdir(join(dest, sub), { recursive: true })
  }
  const titles = titlesOf([...manifest.tree, ...manifest.trash.map((item) => item.node)])
  const chapters = collectDocumentIds([...manifest.tree, ...manifest.trash.map((item) => item.node)])
  const damaged = new Set<string>()
  for (const nodeId of chapters) {
    const name = chapterFile(nodeId)
    names.delete(name)
    if (!(await take(name, (dir, _name, known) => chapterIn(dir, nodeId, known)))) damaged.add(titles.get(nodeId) ?? '')
  }
  names.delete(MANIFEST_FILENAME)
  await writeSynced(join(dest, MANIFEST_FILENAME), await fs.readFile(join(src, MANIFEST_FILENAME)))
  for (const name of names) {
    if (await take(name, fileIn)) continue
    // A chapter that is in no tree is nobody's loss.
    const title = titles.get(basename(name, '.json'))
    if (title !== undefined) damaged.add(title)
    else if (name === CARDS_FILENAME) damaged.add(tMain('canvas.cards'))
  }
  return [...damaged]
}

/** While a restore replaces files, the replaced ones are in `.restore-…/old`. */
const STAGE_PATTERN = /^\.restore-[0-9a-f-]{36}$/

/** Bring back what a restore had replaced before it stopped halfway. */
async function undoSwap(projectPath: string, stage: string): Promise<void> {
  const old = join(stage, 'old')
  for (const item of await namesIn(old)) {
    await fs.rm(join(projectPath, item), { recursive: true, force: true })
    await move(join(old, item), join(projectPath, item))
  }
}

/** Clean up after a restore cut off by a crash. Call before reading a project. */
export async function finishRestore(projectPath: string): Promise<void> {
  for (const name of await fs.readdir(projectPath).catch(() => [] as string[])) {
    if (!STAGE_PATTERN.test(name)) continue
    await undoSwap(projectPath, join(projectPath, name))
    await fs.rm(join(projectPath, name), { recursive: true, force: true })
  }
}

/**
 * Restore the project from a copy. The current state is copied first, the
 * restored one is put together and checked beside the project, and only then
 * takes its place; if that fails halfway, everything goes back.
 */
export async function restoreSnapshot(
  projectPath: string,
  id: string,
  places: BackupPlaces,
  /** Where the current state is copied to. */
  copyTo = places
): Promise<RestoreResult> {
  await findCopy(places, id)
  await createSnapshot(projectPath, 'pre-restore', copyTo)

  const stage = join(projectPath, `.restore-${randomUUID()}`)
  const fresh = join(stage, 'new')
  const old = join(stage, 'old')
  let damaged: string[]
  try {
    await fs.mkdir(fresh, { recursive: true })
    damaged = await assemble(places, id, fresh, projectPath)
    // Pictures are only added. One the restored chapters do not use is
    // harmless, and the copy made above may still need it.
    await linkPictures(join(await findCopy(places, id), IMAGES_DIRNAME), join(projectPath, IMAGES_DIRNAME))
  } catch (error) {
    await fs.rm(stage, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }

  try {
    await fs.mkdir(old)
    for (const item of await namesIn(fresh)) {
      const target = join(projectPath, item)
      if (await pathExists(target)) await move(target, join(old, item))
      await move(join(fresh, item), target)
    }
    // From here on the restore is done, whatever happens to the leftovers.
    await move(old, join(stage, 'replaced'))
  } catch (error) {
    await undoSwap(projectPath, stage)
    await fs.rm(stage, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
  await fs.rm(stage, { recursive: true, force: true }).catch(() => undefined)
  return { manifest: await readManifest(projectPath), damaged }
}

// --- One chapter ---

/** Earlier texts of a chapter, newest first, each once. */
export async function chapterVersions(
  projectPath: string,
  places: BackupPlaces,
  nodeId: string
): Promise<ChapterVersion[]> {
  const name = chapterFile(nodeId)
  const now = await readIfThere(documentFilePath(projectPath, nodeId)).catch(() => null)
  let last = now ? hashOf(name, now) : ''
  const versions: ChapterVersion[] = []
  for (const { id, createdAt, reason } of await listSnapshots(places)) {
    const dir = await findCopy(places, id).catch(() => null)
    if (!dir) continue
    const files = (await readMeta(dir))?.files
    if (files && (!files[name] || files[name] === last)) continue
    const data = await chapterIn(dir, nodeId, files)
    if (!data) continue
    const hash = hashOf(name, data)
    if (hash === last) continue
    last = hash
    const doc = JSON.parse(new TextDecoder().decode(data)) as DocumentContent
    versions.push({ id, createdAt, reason, words: countDocument(doc).words })
  }
  return versions
}

/** The text of a chapter as it is in a copy. */
export async function chapterVersion(places: BackupPlaces, id: string, nodeId: string): Promise<DocumentContent> {
  safeBackupId(id)
  for (const place of places) {
    const dir = join(place, id)
    const data = await chapterIn(dir, nodeId, (await readMeta(dir))?.files)
    if (data) return JSON.parse(new TextDecoder().decode(data)) as DocumentContent
  }
  throw new Error(tMain('main.errSnapshotMissing'))
}

// --- Projects that are gone or cannot be opened ---

/** In a folder of copies outside the project: whose they are. */
const ORIGIN_FILENAME = 'origin.json'

/** Copies of one project, wherever it was. */
export interface CopiesOf {
  title: string
  /** '' when it is not known (copies made before 1.0.50). */
  projectPath: string
  places: BackupPlaces
  copies: BackupInfo[]
}

/** The copies found in one folder; null when there are none. */
export async function copiesOf(place: string, projectPath = ''): Promise<CopiesOf | null> {
  const copies = (await copiesIn(place).catch(() => [])).map(infoOf)
  if (copies.length === 0) return null
  let title = projectPath && projectTitle(projectPath)
  if (!projectPath) {
    try {
      const origin = JSON.parse(await fs.readFile(join(place, ORIGIN_FILENAME), 'utf8')) as Record<string, unknown>
      if (typeof origin.projectPath === 'string') projectPath = origin.projectPath
      if (typeof origin.title === 'string') title = origin.title
    } catch {
      title = await readManifest(join(place, copies[0].id)).then((m) => m.title, () => '')
    }
  }
  return { title: title || basename(place), projectPath, places: [place], copies }
}

/** All projects that have copies in a folder outside the projects. */
export async function projectsIn(root: string): Promise<CopiesOf[]> {
  const found: CopiesOf[] = []
  for (const name of await namesIn(root).catch(() => [])) {
    const project = await copiesOf(join(root, name))
    if (project) found.push(project)
  }
  return found
}

/** What a project keeps beside the written: conversations, statistics. */
const NOT_COPIED = new Set([...WRITTEN_DIRS, ...WRITTEN_FILES, BACKUPS_DIRNAME, IMAGES_DIRNAME])

/**
 * Make a project out of a copy, in a new folder: whatever is left of the old
 * one stays as it is.
 */
export async function recoverProject(from: CopiesOf, id: string, target: string): Promise<RestoreResult> {
  const exists = await pathExists(target)
  if (exists && (await fs.readdir(target)).length > 0) {
    throw new Error(tMain('main.errProjectExists', { name: basename(target) }))
  }
  const stage = join(dirname(target), `.restore-${randomUUID()}`)
  try {
    await fs.mkdir(stage, { recursive: true })
    const damaged = await assemble(from.places, id, stage, from.projectPath || null)
    await linkPictures(join(await findCopy(from.places, id), IMAGES_DIRNAME), join(stage, IMAGES_DIRNAME))
    if (from.projectPath) {
      for (const name of await namesIn(from.projectPath).catch(() => [])) {
        if (NOT_COPIED.has(name) || name.startsWith('.')) continue
        await fs.cp(join(from.projectPath, name), join(stage, name), { recursive: true }).catch(() => undefined)
      }
    }
    if (exists) await fs.rmdir(target)
    await move(stage, target)
    return { manifest: await readManifest(target), damaged }
  } catch (error) {
    await fs.rm(stage, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}
