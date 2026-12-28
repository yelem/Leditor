import type { TreeNode } from '@shared/project-types'

/**
 * Lightweight read-only tree traversals for the renderer.
 * Tree mutations happen in main (domain layer) and arrive as a ready manifest.
 */

/** Find a node by id. */
export function findNode(tree: TreeNode[], id: string): TreeNode | null {
  for (const node of tree) {
    if (node.id === id) return node
    const found = findNode(node.children, id)
    if (found) return found
  }
  return null
}

/** Node title by id (or null). */
export function findNodeTitle(tree: TreeNode[], id: string): string | null {
  return findNode(tree, id)?.title ?? null
}

export interface TreeIndex {
  /** Parent id (null — root) for every node. */
  parentOf: Map<string, string | null>
  /** Node index among its siblings. */
  indexOf: Map<string, number>
  /** The node itself by id. */
  nodeOf: Map<string, TreeNode>
}

/** Build tree indexes for fast lookups during DnD/context menus. */
export function indexTree(tree: TreeNode[]): TreeIndex {
  const parentOf = new Map<string, string | null>()
  const indexOf = new Map<string, number>()
  const nodeOf = new Map<string, TreeNode>()

  const walk = (nodes: TreeNode[], parentId: string | null): void => {
    nodes.forEach((node, i) => {
      parentOf.set(node.id, parentId)
      indexOf.set(node.id, i)
      nodeOf.set(node.id, node)
      walk(node.children, node.id)
    })
  }
  walk(tree, null)

  return { parentOf, indexOf, nodeOf }
}

/** Collect all tree documents as {id, title} in traversal order. */
export function collectDocuments(tree: TreeNode[]): Array<{ id: string; title: string }> {
  const out: Array<{ id: string; title: string }> = []
  const walk = (nodes: TreeNode[]): void => {
    for (const n of nodes) {
      if (n.type === 'document') out.push({ id: n.id, title: n.title })
      if (n.children.length > 0) walk(n.children)
    }
  }
  walk(tree)
  return out
}

/** Documents among the picked nodes and inside them, each once, in tree order. */
export function documentsIn(tree: TreeNode[], ids: ReadonlySet<string>): Array<{ id: string; title: string }> {
  const out: Array<{ id: string; title: string }> = []
  const walk = (nodes: TreeNode[], inside: boolean): void => {
    for (const n of nodes) {
      const picked = inside || ids.has(n.id)
      if (picked && n.type === 'document') out.push({ id: n.id, title: n.title })
      walk(n.children, picked)
    }
  }
  walk(tree, false)
  return out
}

/** Documents in tree order with the path of folders above them ("Part 1 / Act 2"). */
export function documentsWithPath(tree: TreeNode[]): Array<{ id: string; title: string; path: string }> {
  const out: Array<{ id: string; title: string; path: string }> = []
  const walk = (nodes: TreeNode[], path: string[]): void => {
    for (const n of nodes) {
      if (n.type === 'document') out.push({ id: n.id, title: n.title, path: path.join(' / ') })
      if (n.children.length > 0) walk(n.children, n.type === 'folder' ? [...path, n.title] : path)
    }
  }
  walk(tree, [])
  return out
}

/** Whether `nodeId` is a descendant of (or the same as) `ancestorId`. */
export function isDescendant(tree: TreeNode[], ancestorId: string, nodeId: string): boolean {
  if (ancestorId === nodeId) return true
  const ancestor = findNode(tree, ancestorId)
  return ancestor ? findNode(ancestor.children, nodeId) !== null : false
}

/** The tree with folders and chapters only. */
export function withoutCanvases(tree: TreeNode[]): TreeNode[] {
  return tree
    .filter((n) => n.type !== 'canvas')
    .map((n) => (n.children.length > 0 ? { ...n, children: withoutCanvases(n.children) } : n))
}

/** Canvases in tree order with the path of folders above them. */
export function canvasesWithPath(tree: TreeNode[]): Array<{ id: string; title: string; path: string }> {
  const out: Array<{ id: string; title: string; path: string }> = []
  const walk = (nodes: TreeNode[], path: string[]): void => {
    for (const n of nodes) {
      if (n.type === 'canvas') out.push({ id: n.id, title: n.title, path: path.join(' / ') })
      if (n.children.length > 0) walk(n.children, [...path, n.title])
    }
  }
  walk(tree, [])
  return out
}
