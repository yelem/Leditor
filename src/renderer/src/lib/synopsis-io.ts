import type { ProjectManifest } from '@shared/project-types'
import { registerFlusher, registerUnsaved } from './flush-registry'
import { createWriteQueue } from './write-queue'

/** Writing chapter synopses; see write-queue for what happens on failure. */

let written: (path: string, manifest: ProjectManifest) => void = () => undefined

const queue = createWriteQueue<string>(async (key, text) => {
  const at = key.lastIndexOf('\n')
  const path = key.slice(0, at)
  written(path, await window.api.tree.setSynopsis(path, key.slice(at + 1), text))
})

export const writeSynopsis = (path: string, id: string, text: string): Promise<void> => queue.save(`${path}\n${id}`, text)

/** Told the project as it is after each write. */
export const onSynopsisWritten = (fn: typeof written): void => void (written = fn)

registerFlusher(queue.retry)
registerUnsaved(queue.unsaved)
