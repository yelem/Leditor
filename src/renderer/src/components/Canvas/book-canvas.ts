import { useMemo } from 'react'
import { workOf } from '@shared/card-types'
import type { TreeNode } from '@shared/project-types'
import { useProject } from '@renderer/store'
import { useT } from '@renderer/lib/i18n'

/**
 * The canvases of a book. They are kept in the project next to its chapters
 * (and so are moved, copied and deleted with the book), but they are no
 * chapters: the tree does not list them, a switch leads to them instead.
 */
const lastKey = (path: string, workId: string): string => `book-editor.workCanvas:${path}\n${workId}`

/** The canvas a book is opened with next time. */
export const rememberCanvas = (path: string, workId: string, id: string): void =>
  localStorage.setItem(lastKey(path, workId), id)

function canvasesOf(tree: TreeNode[], workId: string): TreeNode[] {
  const out: TreeNode[] = []
  const walk = (nodes: TreeNode[]): void => {
    for (const n of nodes) {
      if (n.type === 'canvas' && workOf(tree, n.id) === workId) out.push(n)
      walk(n.children)
    }
  }
  walk(tree)
  return out
}

/** Pressed twice before the first canvas is there: one is made, not two. */
let making = false

export interface BookCanvas {
  /** Canvases of the book of what is open. */
  list: TreeNode[]
  /** Go to the book's canvas; the first time it is made. */
  show: () => void
  /** Back to the text. */
  hide: () => void
  /** One more canvas of the book. */
  add: () => Promise<string | null>
}

export function useBookCanvas(): BookCanvas {
  const t = useT()
  const { projectPath, manifest, activeDocId, canvasId, openCanvas, closeCanvas, createTreeNode, renameTreeNode } =
    useProject()
  return useMemo(() => {
    const tree = manifest?.tree ?? []
    const open = canvasId ?? activeDocId
    // Nothing is open: the first book.
    const workId = open ? workOf(tree, open) : (tree.find((n) => n.type === 'folder')?.id ?? '')
    const list = canvasesOf(tree, workId)
    const add = async (): Promise<string | null> => {
      if (making) return null
      making = true
      try {
        const id = await createTreeNode(workId || null, 'canvas')
        // Told apart from the first one.
        if (id && list.length > 0) await renameTreeNode(id, `${t('tree.newCanvas')} ${list.length + 1}`)
        return id
      } finally {
        making = false
      }
    }
    return {
      list,
      add,
      hide: closeCanvas,
      show: () => {
        if (!projectPath || canvasId) return
        const last = localStorage.getItem(lastKey(projectPath, workId))
        const canvas = list.find((c) => c.id === last) ?? list[0]
        if (canvas) openCanvas(canvas.id)
        else void add()
      }
    }
  }, [projectPath, manifest, activeDocId, canvasId, openCanvas, closeCanvas, createTreeNode, renameTreeNode, t])
}
