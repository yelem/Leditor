import { useMemo, useState } from 'react'
import type { TreeNode } from '@shared/project-types'
import { pickState, setPicked } from '@shared/context-selection'
import { useT } from '@renderer/lib/i18n'
import { withoutCanvases } from '@renderer/lib/tree'
import { Icon } from '@renderer/components/common/Icon'
import './context-dialog.css'

/** Folders to show expanded at first: those with only some chapters picked. */
function partlyPicked(tree: TreeNode[], ids: ReadonlySet<string>): Set<string> {
  const out = new Set<string>()
  const walk = (nodes: TreeNode[]): void => {
    for (const n of nodes) {
      if (pickState(n, ids, false) !== 'partial') continue
      out.add(n.id)
      walk(n.children)
    }
  }
  walk(tree)
  return out
}

interface ChapterTreeProps {
  tree: TreeNode[]
  /** Marked as the open one. */
  activeDocId: string | null
  /** Picked folders and chapters (see context-selection). */
  nodeIds: string[]
  onChange: (nodeIds: string[]) => void
}

/** Folders and chapters with check boxes. */
export function ChapterTree({ tree: all, activeDocId, nodeIds, onChange }: ChapterTreeProps): JSX.Element {
  const t = useT()
  const tree = useMemo(() => withoutCanvases(all), [all])
  const ids = useMemo(() => new Set(nodeIds), [nodeIds])
  const [expanded, setExpanded] = useState(() => partlyPicked(tree, ids))

  const toggleFolder = (id: string): void =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })

  const renderNodes = (nodes: TreeNode[], depth: number, inherited: boolean): JSX.Element[] =>
    nodes.flatMap((node) => {
      const state = pickState(node, ids, inherited)
      const isFolder = node.type === 'folder'
      const isOpen = expanded.has(node.id)
      const row = (
        <div key={node.id} className={`assist__row${isFolder ? ' assist__row--folder' : ''}`} style={{ paddingLeft: depth * 16 }}>
          {isFolder && node.children.length > 0 ? (
            <button
              type="button"
              className="assist__toggle"
              aria-expanded={isOpen}
              aria-label={t(isOpen ? 'ctx.collapse' : 'ctx.expand')}
              onClick={() => toggleFolder(node.id)}
            >
              <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={12} />
            </button>
          ) : (
            <span className="assist__spacer" />
          )}
          <label className="assist__label" title={node.title}>
            <input
              type="checkbox"
              checked={state === 'on'}
              ref={(el) => {
                if (el) el.indeterminate = state === 'partial'
              }}
              onChange={() =>
                onChange(setPicked(tree, nodeIds, node.id, state !== 'on'))
              }
            />
            {isFolder && <Icon name="folder" size={14} />}
            <span className="assist__name">{node.title}</span>
            {node.id === activeDocId && <span className="assist__open">{t('ctx.open')}</span>}
          </label>
        </div>
      )
      if (!isFolder || !isOpen) return [row]
      return [row, ...renderNodes(node.children, depth + 1, inherited || ids.has(node.id))]
    })

  return <div>{renderNodes(tree, 0, false)}</div>
}
