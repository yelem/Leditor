/**
 * The part of node:fs that the main-process code uses, over a Map in memory.
 * Paths are absolute with forward slashes. Errors carry the same `code` as
 * Node's, because the callers look at it.
 */
import { Buffer } from 'buffer'

interface File {
  data: Uint8Array
  mtimeMs: number
}

const files = new Map<string, File>()
/** Folders and when they were made. */
const dirs = new Map<string, number>([['/', 0]])
const decoder = new TextDecoder()
const encoder = new TextEncoder()

const clean = (path: string): string => path.replace(/\/+/g, '/').replace(/(.)\/$/, '$1')
const parent = (path: string): string => path.slice(0, path.lastIndexOf('/')) || '/'
const inside = (path: string, dir: string): boolean => path.startsWith(dir === '/' ? '/' : `${dir}/`)

function fail(code: string, call: string, path: string): Error {
  return Object.assign(new Error(`${code}: ${call} '${path}'`), { code })
}

/** Callers cache by time and size, so two writes never share a time. */
let lastTime = 0
const now = (): number => (lastTime = Math.max(lastTime + 1, Date.now()))

function getFile(path: string, call: string): File {
  const file = files.get(clean(path))
  if (!file) throw fail(dirs.has(clean(path)) ? 'EISDIR' : 'ENOENT', call, path)
  return file
}

function put(path: string, data: Uint8Array | string): void {
  const target = clean(path)
  if (dirs.has(target)) throw fail('EISDIR', 'open', path)
  if (!dirs.has(parent(target))) throw fail('ENOENT', 'open', path)
  files.set(target, { data: typeof data === 'string' ? encoder.encode(data) : data.slice(), mtimeMs: now() })
}

/** The bytes of a file, for code of the demo that cannot wait. */
export const readNow = (path: string): Uint8Array | null => files.get(clean(path))?.data ?? null

/** Names directly inside a folder. */
function children(dir: string): string[] {
  const names = new Set<string>()
  for (const path of [...files.keys(), ...dirs.keys()]) {
    if (path !== dir && inside(path, dir)) names.add(path.slice(dir === '/' ? 1 : dir.length + 1).split('/')[0])
  }
  return [...names].sort()
}

interface Options {
  recursive?: boolean
  force?: boolean
}

function readFile(path: string): Promise<Buffer>
function readFile(path: string, encoding: 'utf8'): Promise<string>
async function readFile(path: string, encoding?: 'utf8'): Promise<Buffer | string> {
  const { data } = getFile(path, 'open')
  return encoding ? decoder.decode(data) : Buffer.from(data)
}

async function mkdir(path: string, options: Options = {}): Promise<void> {
  const target = clean(path)
  if (files.has(target) || (dirs.has(target) && !options.recursive)) throw fail('EEXIST', 'mkdir', path)
  if (!options.recursive && !dirs.has(parent(target))) throw fail('ENOENT', 'mkdir', path)
  for (let dir = target; !dirs.has(dir); dir = parent(dir)) {
    if (files.has(dir)) throw fail('ENOTDIR', 'mkdir', path)
    dirs.set(dir, now())
  }
}

async function stat(path: string): Promise<{
  size: number
  mtimeMs: number
  isDirectory: () => boolean
  isFile: () => boolean
}> {
  const made = dirs.get(clean(path))
  const isDir = made !== undefined
  const file = isDir ? null : getFile(path, 'stat')
  return {
    size: file?.data.length ?? 0,
    mtimeMs: file?.mtimeMs ?? made ?? 0,
    isDirectory: () => isDir,
    isFile: () => !isDir
  }
}

async function rename(from: string, to: string): Promise<void> {
  const [source, target] = [clean(from), clean(to)]
  if (dirs.has(source)) {
    if (files.has(target) || children(target).length > 0) throw fail('ENOTEMPTY', 'rename', to)
    if (!dirs.has(parent(target))) throw fail('ENOENT', 'rename', to)
    for (const list of [files, dirs] as Map<string, unknown>[]) {
      for (const [path, value] of [...list]) {
        if (path !== source && !inside(path, source)) continue
        list.delete(path)
        list.set(target + path.slice(source.length), value)
      }
    }
    return
  }
  const file = getFile(from, 'rename')
  if (!dirs.has(parent(clean(to)))) throw fail('ENOENT', 'rename', to)
  if (dirs.has(clean(to))) throw fail('EISDIR', 'rename', to)
  files.delete(clean(from))
  files.set(clean(to), file)
}

async function rm(path: string, options: Options = {}): Promise<void> {
  const target = clean(path)
  if (files.delete(target)) return
  if (!dirs.has(target)) {
    if (options.force) return
    throw fail('ENOENT', 'rm', path)
  }
  if (!options.recursive) throw fail('ERR_FS_EISDIR', 'rm', path)
  for (const key of files.keys()) if (inside(key, target)) files.delete(key)
  for (const key of dirs.keys()) if (key !== '/' && (key === target || inside(key, target))) dirs.delete(key)
}

interface Entry {
  name: string
  isDirectory: () => boolean
}
function readdir(path: string): Promise<string[]>
function readdir(path: string, options: { withFileTypes: true }): Promise<Entry[]>
async function readdir(path: string, options?: { withFileTypes: true }): Promise<string[] | Entry[]> {
  const dir = clean(path)
  if (!dirs.has(dir)) throw fail('ENOENT', 'scandir', path)
  const names = children(dir)
  if (!options) return names
  return names.map((name) => ({ name, isDirectory: () => dirs.has(clean(`${dir}/${name}`)) }))
}

async function copyFile(from: string, to: string): Promise<void> {
  put(to, getFile(from, 'copyfile').data)
}

async function cp(
  from: string,
  to: string,
  options: { recursive?: boolean; filter?: (from: string, to: string) => boolean } = {}
): Promise<void> {
  if (options.filter && !options.filter(from, to)) return
  if (!dirs.has(clean(from))) return copyFile(from, to)
  if (!options.recursive) throw fail('ERR_FS_EISDIR', 'cp', from)
  await mkdir(to, { recursive: true })
  for (const name of children(clean(from))) await cp(`${from}/${name}`, `${to}/${name}`, options)
}

export const promises = {
  access: async (path: string): Promise<void> => {
    if (!files.has(clean(path)) && !dirs.has(clean(path))) throw fail('ENOENT', 'access', path)
  },
  readFile,
  writeFile: async (path: string, data: Uint8Array | string, _encoding?: 'utf8'): Promise<void> => put(path, data),
  open: async (path: string, _flags: 'w') => {
    put(path, '')
    return {
      writeFile: async (data: Uint8Array | string, _encoding?: 'utf8'): Promise<void> => put(path, data),
      sync: async (): Promise<void> => undefined,
      close: async (): Promise<void> => undefined
    }
  },
  mkdir,
  stat,
  rename,
  rm,
  rmdir: async (path: string): Promise<void> => {
    if (children(clean(path)).length > 0) throw fail('ENOTEMPTY', 'rmdir', path)
    await rm(path, { recursive: true })
  },
  readdir,
  copyFile,
  /** The same bytes under two names: files are replaced here, never changed in place. */
  link: async (from: string, to: string): Promise<void> => {
    const file = getFile(from, 'link')
    if (files.has(clean(to))) throw fail('EEXIST', 'link', to)
    if (!dirs.has(parent(clean(to)))) throw fail('ENOENT', 'link', to)
    files.set(clean(to), file)
  },
  cp
}
