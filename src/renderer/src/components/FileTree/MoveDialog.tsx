import { useEffect, useMemo, useRef, useState } from 'react'
import type { TreeNode } from '@shared/project-types'
import { indexTree } from '@renderer/lib/tree'
import { useFrameDim } from '@renderer/lib/frame-dim'
import { useT } from '@renderer/lib/i18n'
import { Icon } from '@renderer/components/common/Icon'
import '@renderer/components/common/modal.css'

interface Place {
  /** null — outside of all folders. */
  id: string | null
  title: string
  path: string
  depth: number
}

interface MoveDialogProps {
  tree: TreeNode[]
  ids: string[]
  onMove: (folderId: string | null) => void
  onClose: () => void
}

/** The folder to move chapters and folders to: chosen in a list, found by name. */
export function MoveDialog({ tree, ids, onMove, onClose }: MoveDialogProps): JSX.Element {
  const t = useT()
  const [query, setQuery] = useState('')
  /** The row Enter takes; none until something is typed or chosen. */
  const [at, setAt] = useState(-1)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  useFrameDim(true)
  useEffect(() => inputRef.current?.focus(), [])

  const places = useMemo(() => {
    const moved = new Set(ids)
    const { parentOf } = indexTree(tree)
    const homes = new Set(ids.map((id) => parentOf.get(id) ?? null))
    const out: Place[] = [{ id: null, title: t('tree.moveOut'), path: '', depth: 0 }]
    const walk = (nodes: TreeNode[], path: string[]): void => {
      for (const n of nodes) {
        // Not into what is moved itself.
        if (n.type !== 'folder' || moved.has(n.id)) continue
        out.push({ id: n.id, title: n.title, path: path.join(' / '), depth: path.length })
        walk(n.children, [...path, n.title])
      }
    }
    walk(tree, [])
    // They are all there already.
    return homes.size === 1 ? out.filter((p) => !homes.has(p.id)) : out
  }, [tree, ids, t])

  const q = query.trim().toLowerCase()
  const shown = q ? places.filter((p) => p.title.toLowerCase().includes(q)) : places

  useEffect(() => {
    listRef.current?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' })
  }, [at, q])

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') onClose()
    else if (e.key === 'Enter' && e.target === inputRef.current) {
      if (shown[at]) onMove(shown[at].id)
    } else if (e.key === 'ArrowDown') setAt(Math.min(shown.length - 1, at + 1))
    else if (e.key === 'ArrowUp') setAt(Math.max(0, at - 1))
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div className="modal__backdrop" onMouseDown={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={t('tree.moveTitle')}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <h2 className="modal__title">{t('tree.moveTitle')}</h2>
        <input
          ref={inputRef}
          className="tree-move__search"
          value={query}
          placeholder={t('tree.moveFind')}
          aria-label={t('tree.moveFind')}
          onChange={(e) => {
            setQuery(e.target.value)
            setAt(e.target.value.trim() ? 0 : -1)
          }}
          spellCheck={false}
        />
        <div className="tree-move__list" ref={listRef}>
          {shown.map((p, i) => (
            <button
              key={p.id ?? ''}
              type="button"
              className={`tree-move__row${i === at ? ' is-active' : ''}`}
              style={{ paddingLeft: 8 + (q ? 0 : p.depth * 15) }}
              title={p.path ? `${p.path} / ${p.title}` : p.title}
              onClick={() => onMove(p.id)}
            >
              <Icon name={p.id === null ? 'file' : 'folder'} size={14} />
              <span className="tree-move__name">{p.title}</span>
              {q && p.path && <span className="tree-move__path">{p.path}</span>}
            </button>
          ))}
          {shown.length === 0 && <div className="tree-move__empty">{t('canvas.nothingFound')}</div>}
        </div>
        <div className="modal__actions">
          <button type="button" className="modal__btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
        </div>
      </div>
    </div>
  )
}
