/**
 * Stand-in for the electron module. The preload script and the handlers of the
 * main process both run in the page and meet here: invoke() calls the handler,
 * send() calls the listeners.
 */
import { promises as fs } from './fs'

type Handler = (event: IpcEvent, ...args: never[]) => unknown
type Listener = (event: unknown, payload: unknown) => void

interface IpcEvent {
  sender: { send: (channel: string, payload?: unknown) => void }
}

const handlers = new Map<string, Handler>()
const listeners = new Map<string, Set<Listener>>()

export function send(channel: string, payload?: unknown): void {
  // Later, as a message from another process would arrive.
  setTimeout(() => {
    for (const listener of [...(listeners.get(channel) ?? [])]) listener({}, structuredClone(payload))
  })
}

const watchers = new Map<string, () => void>()

/** Tell when the interface has used a channel successfully. */
export function whenUsed(channel: string, tell: () => void): void {
  watchers.set(channel, tell)
}

const event: IpcEvent = { sender: { send } }

export const ipcMain = {
  handle(channel: string, handler: Handler): void {
    handlers.set(channel, handler)
  }
}

export const ipcRenderer = {
  async invoke(channel: string, ...args: unknown[]): Promise<unknown> {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`No handler registered for '${channel}'`)
    // Values are copied on the way in and out, as between processes: neither
    // side may see the other change an object it holds.
    const result = structuredClone(await handler(event, ...(structuredClone(args) as never[])))
    watchers.get(channel)?.()
    return result
  },
  on(channel: string, listener: Listener): void {
    if (!listeners.has(channel)) listeners.set(channel, new Set())
    listeners.get(channel)?.add(listener)
  },
  removeListener(channel: string, listener: Listener): void {
    listeners.get(channel)?.delete(listener)
  }
}

export const contextBridge = {
  exposeInMainWorld(name: string, api: unknown): void {
    Object.assign(window, { [name]: api })
  }
}

/** Files dropped on the page have no path here. */
export const webUtils = { getPathForFile: (): string => '' }

export const app = {
  getPath: (name: string): string => `/${name}`,
  getVersion: (): string => __APP_VERSION__
}

/** The proposed path, with a number when it is taken: "My Book (2).bookproj". */
async function freePath(path: string): Promise<string> {
  const [, base, ext] = /^(.*?)(\.[^./]*)?$/.exec(path) ?? [path, path, '']
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? path : `${base} (${n})${ext ?? ''}`
    if (!(await fs.access(candidate).then(() => true, () => false))) return candidate
  }
}

/** One of the folders in `dir`: the only one at once, else as the visitor picks. */
async function pickFolder(dir: string, title: string): Promise<string | null> {
  const names = await fs.readdir(dir).catch(() => [])
  if (names.length < 2) return names.length ? `${dir}/${names[0]}` : null
  const box = document.createElement('dialog')
  box.className = 'demo-pick'
  const heading = document.createElement('h2')
  heading.textContent = title
  box.append(heading)
  for (const name of names) {
    const button = document.createElement('button')
    button.textContent = name.replace(/\.bookproj$/, '')
    button.onclick = () => box.close(name)
    box.append(button)
  }
  document.body.append(box)
  box.showModal()
  await new Promise((done) => box.addEventListener('close', done, { once: true }))
  box.remove()
  return box.returnValue ? `${dir}/${box.returnValue}` : null
}

/** System windows of the demo: a save gets the proposed name, folders are listed. */
export const dialog = {
  showSaveDialog: async ({ defaultPath }: { defaultPath?: string }) =>
    defaultPath ? { canceled: false, filePath: await freePath(defaultPath) } : { canceled: true, filePath: '' },
  showOpenDialog: async ({ defaultPath, title }: { defaultPath?: string; title?: string }) => {
    const path = defaultPath ? await pickFolder(defaultPath, title ?? '') : null
    return { canceled: !path, filePaths: path ? [path] : [] }
  }
}

export const shell = { openPath: async (): Promise<string> => '' }

/** Pictures are shown through blob: addresses, see image-types.ts. */
export const protocol = { registerSchemesAsPrivileged: (): void => undefined, handle: (): void => undefined }
