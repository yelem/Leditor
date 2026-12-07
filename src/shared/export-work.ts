import type { TreeNode } from './project-types'
import type { ExportGranularity } from './export-types'

/**
 * The work an export belongs to: the top-level folder of the project that
 * holds everything being exported. One project often holds several works,
 * each exported to its own folder, so the export folder is remembered per
 * work. Null when the export is not inside a single work (the whole project,
 * every folder, a selection across works, a chapter at the top level).
 */
export function exportWorkId(
  tree: TreeNode[],
  granularity: ExportGranularity,
  currentDocId?: string | null,
  nodeIds?: string[]
): string | null {
  const ids =
    granularity === 'current'
      ? currentDocId
        ? [currentDocId]
        : []
      : granularity === 'selection'
        ? (nodeIds ?? [])
        : []
  if (ids.length === 0) return null

  const contains = (node: TreeNode, id: string): boolean =>
    node.id === id || node.children.some((child) => contains(child, id))

  let work: TreeNode | null = null
  for (const id of ids) {
    const top = tree.find((node) => contains(node, id))
    if (!top || top.type !== 'folder') return null
    if (work && work.id !== top.id) return null
    work = top
  }
  return work?.id ?? null
}
