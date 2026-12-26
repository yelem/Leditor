import type { TreeNode } from './project-types'

/**
 * Which chapters, besides the open one, the assistant gets as context.
 *
 * The choice is a set of picked node ids. A picked folder stands for everything
 * inside it, so chapters added to it later are included without another click.
 */

/** What is sent of the picked chapters: the whole text or a short summary. */
export type ContextMode = 'full' | 'summary'

/** What the assistant gets for one work (a top-level folder of the project). */
export interface WorkContext {
  mode: ContextMode
  /** Picked folders and documents. Ids gone from the tree (trash) are ignored. */
  nodeIds: string[]
  /** The user's standing instructions for this work. */
  instructions: string
  /** Send the story cards of this work. */
  cards: boolean
}

/**
 * The assistant's settings as stored with the project. One project often holds
 * several works, so each has its own: moving to a chapter of another work must
 * not bring along the characters of the previous one.
 */
export interface ProjectChatContext {
  /** Instructions for every work. */
  instructions: string
  /** By work id (see exportWorkId); '' — chapters outside any folder. */
  works: Record<string, WorkContext>
}

/** Instructions go with every message: they are kept short. */
export const MAX_INSTRUCTIONS_CHARS = 4000

export const DEFAULT_WORK_CONTEXT: WorkContext = {
  mode: 'full',
  nodeIds: [],
  instructions: '',
  cards: true
}

export type PickState = 'on' | 'off' | 'partial'

const record = (data: unknown): Record<string, unknown> =>
  data && typeof data === 'object' ? (data as Record<string, unknown>) : {}

const instructionsText = (data: unknown): string =>
  typeof data === 'string' ? data.slice(0, MAX_INSTRUCTIONS_CHARS) : ''

/** Make stored or received data safe to use. */
export function sanitizeChatContext(data: unknown): ProjectChatContext {
  const raw = record(data)
  const works = Object.entries(record(raw.works)).map(([id, value]): [string, WorkContext] => {
    const work = record(value)
    return [
      id,
      {
        mode: work.mode === 'summary' ? 'summary' : 'full',
        nodeIds: Array.isArray(work.nodeIds)
          ? [...new Set(work.nodeIds.filter((n): n is string => typeof n === 'string'))]
          : [],
        instructions: instructionsText(work.instructions),
        // Absent in files written before there were cards.
        cards: work.cards !== false
      }
    ]
  })
  return { instructions: instructionsText(raw.instructions), works: Object.fromEntries(works) }
}

/** Picked documents in tree order. */
export function pickedDocumentIds(tree: TreeNode[], ids: ReadonlySet<string>): string[] {
  const out: string[] = []
  const walk = (nodes: TreeNode[], inherited: boolean): void => {
    for (const n of nodes) {
      const on = inherited || ids.has(n.id)
      if (n.type === 'document' && on) out.push(n.id)
      walk(n.children, on)
    }
  }
  walk(tree, false)
  return out
}

/** Checkbox state of a node. `inherited` — a folder above it is picked. */
export function pickState(node: TreeNode, ids: ReadonlySet<string>, inherited: boolean): PickState {
  if (inherited || ids.has(node.id)) return 'on'
  if (node.children.length === 0) return 'off'
  const states = node.children.map((c) => pickState(c, ids, false))
  if (states.every((s) => s === 'on')) return 'on'
  return states.every((s) => s === 'off') ? 'off' : 'partial'
}

function collectIds(nodes: TreeNode[], out = new Set<string>()): Set<string> {
  for (const n of nodes) {
    out.add(n.id)
    collectIds(n.children, out)
  }
  return out
}

/**
 * Pick or unpick a node with everything inside it. Unpicking a chapter of a
 * picked folder leaves the rest of that folder picked.
 */
export function setPicked(
  tree: TreeNode[],
  nodeIds: string[],
  targetId: string,
  picked: boolean
): string[] {
  const ids = new Set(nodeIds)
  const known = collectIds(tree)
  if (!known.has(targetId)) return nodeIds
  // Nodes in the trash keep their pick: it is back when they are restored.
  const next = nodeIds.filter((id) => !known.has(id))

  const walk = (nodes: TreeNode[], inherited: boolean): void => {
    for (const n of nodes) {
      const on = inherited || ids.has(n.id)
      if (n.id === targetId) {
        if (picked) next.push(n.id)
        continue
      }
      if (on && (picked || !collectIds(n.children).has(targetId))) {
        next.push(n.id)
        continue
      }
      walk(n.children, on)
    }
  }
  walk(tree, false)
  return next
}
