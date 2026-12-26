import { useCallback, useEffect, useRef, useState } from 'react'
import {
  type ProjectChatContext,
  type WorkContext,
  DEFAULT_WORK_CONTEXT
} from '@shared/context-selection'
import { registerFlusher } from '@renderer/lib/flush-registry'

interface Stored {
  path: string
  value: ProjectChatContext
}

// Writes go one after another, and a load waits for them: otherwise a panel
// closed and opened again could read the state before its own last save.
let lastWrite: Promise<void> = Promise.resolve()

function write(next: Stored): Promise<void> {
  const run = lastWrite.then(() => window.api.workspace.saveChatContext(next.path, next.value))
  lastWrite = run.catch(() => undefined)
  return run
}

export interface ChatContext {
  /** Loaded: until then nothing may be changed (it would overwrite the file). */
  ready: boolean
  /** Instructions for every work of the project. */
  instructions: string
  work: WorkContext
  changeInstructions: (text: string) => void
  changeWork: (patch: Partial<WorkContext>) => void
}

/**
 * The assistant's settings of the project and of one work in it, saved as they
 * change. `version` — read them from disk again when it changes.
 */
export function useChatContext(
  projectPath: string | null,
  workId: string,
  version: number
): ChatContext {
  const [data, setData] = useState<Stored | null>(null)
  const dataRef = useRef<Stored | null>(null)
  const pendingRef = useRef<Stored | null>(null)
  const timerRef = useRef<number | null>(null)

  const flush = useCallback(async (): Promise<void> => {
    if (timerRef.current != null) window.clearTimeout(timerRef.current)
    timerRef.current = null
    const pending = pendingRef.current
    pendingRef.current = null
    if (!pending) return
    try {
      await write(pending)
    } catch {
      // Put it back in the queue unless something newer arrived meanwhile.
      if (!pendingRef.current) pendingRef.current = pending
    }
  }, [])

  useEffect(() => {
    dataRef.current = null
    setData(null)
    if (!projectPath) return
    let cancelled = false
    void lastWrite
      .then(() => window.api.workspace.loadChatContext(projectPath))
      .then((value) => {
        if (cancelled) return
        dataRef.current = { path: projectPath, value }
        setData(dataRef.current)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
      void flush()
    }
  }, [projectPath, version, flush])

  useEffect(() => registerFlusher(flush), [flush])

  const change = useCallback(
    (update: (value: ProjectChatContext) => ProjectChatContext): void => {
      const current = dataRef.current
      if (!current) return
      const next = { path: current.path, value: update(current.value) }
      dataRef.current = next
      pendingRef.current = next
      setData(next)
      if (timerRef.current != null) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => void flush(), 400)
    },
    [flush]
  )

  const changeInstructions = useCallback(
    (instructions: string) => change((v) => ({ ...v, instructions })),
    [change]
  )
  const changeWork = useCallback(
    (patch: Partial<WorkContext>) =>
      change((v) => ({
        ...v,
        works: { ...v.works, [workId]: { ...(v.works[workId] ?? DEFAULT_WORK_CONTEXT), ...patch } }
      })),
    [change, workId]
  )

  // Data of the project just left is not shown for the one being opened.
  const value = data && data.path === projectPath ? data.value : null
  return {
    ready: value !== null,
    instructions: value?.instructions ?? '',
    work: value?.works[workId] ?? DEFAULT_WORK_CONTEXT,
    changeInstructions,
    changeWork
  }
}
