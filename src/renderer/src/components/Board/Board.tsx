import { useEffect, useMemo, useRef, useState } from 'react'
import type { ProjectStats, TreeNode } from '@shared/project-types'
import { useDocVersion, useProject, useSettings } from '@renderer/store'
import { LANGUAGE_LOCALES } from '@shared/i18n'
import { findNode, indexTree, isDescendant } from '@renderer/lib/tree'
import { useT } from '@renderer/lib/i18n'
import { NODE_DRAG } from '@renderer/lib/chapter-drag'
import { registerKeeper } from '@renderer/lib/flush-registry'
import { useDragScroll } from '@renderer/lib/drag-scroll'
import './board.css'
import { Icon } from '@renderer/components/common/Icon'

type DropAt = { id: string; side: 'before' | 'after' } | { folderId: string | null }

/**
 * Card board: the chapters of the project (or one folder) as index cards with
 * their synopses, grouped by folder. Cards are reordered and moved between
 * folders by dragging; a click on the title opens the chapter.
 */
export function Board(): JSX.Element {
  const t = useT()
  const {
    projectPath,
    manifest,
    boardScope,
    closeBoard,
    selectDocument,
    moveTreeNodes,
    setSynopsis,
    activeDocId
  } = useProject()
  const docVersion = useDocVersion()
  const { settings } = useSettings()
  const nf = useMemo(() => new Intl.NumberFormat(LANGUAGE_LOCALES[settings.language]), [settings.language])
  const [counts, setCounts] = useState<Record<string, ProjectStats>>({})
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropAt, setDropAt] = useState<DropAt | null>(null)
  const draftRef = useRef<HTMLTextAreaElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  useDragScroll(scrollRef, dragId !== null)

  const tree = useMemo(() => manifest?.tree ?? [], [manifest])
  const idx = useMemo(() => indexTree(tree), [tree])

  // The scope's root: the whole project, or the folder (with its title).
  const scope = useMemo(() => {
    if (boardScope?.type === 'folder') {
      const node = findNode(tree, boardScope.id)
      if (node) return { title: node.title, folderId: node.id as string | null, nodes: node.children }
    }
    return { title: manifest?.title ?? '', folderId: null as string | null, nodes: tree }
  }, [boardScope, tree, manifest])

  // Word counts per chapter; refreshed after saves.
  useEffect(() => {
    if (!projectPath) return
    let cancelled = false
    window.api.project
      .statsReport(projectPath)
      .then((r) => {
        if (!cancelled) setCounts(r.perDoc)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [projectPath, docVersion, manifest])

  useEffect(() => {
    if (editing) draftRef.current?.focus()
  }, [editing])

  const startEdit = (node: TreeNode): void => {
    setEditing(node.id)
    setDraft(node.synopsis ?? '')
  }
  // The board is closed or the project left with the text still being typed.
  const leave = useRef(() => undefined as void)
  leave.current = () => commitEdit()
  useEffect(() => {
    const off = registerKeeper(() => leave.current())
    return () => {
      off()
      leave.current()
    }
  }, [])
  const commitEdit = (): void => {
    const id = editing
    if (!id) return
    setEditing(null)
    const before = idx.nodeOf.get(id)?.synopsis ?? ''
    if (draft.trim() !== before) void setSynopsis(id, draft)
  }

  // --- Drag & drop ---
  const clearDrag = (): void => {
    setDragId(null)
    setDropAt(null)
  }
  const canDropNear = (targetId: string): boolean =>
    dragId !== null && dragId !== targetId && !isDescendant(tree, dragId, targetId)

  const onCardOver = (e: React.DragEvent, node: TreeNode): void => {
    if (!canDropNear(node.id)) return
    e.preventDefault()
    e.stopPropagation()
    const rect = e.currentTarget.getBoundingClientRect()
    const side = e.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
    setDropAt({ id: node.id, side })
  }
  const onSectionOver = (e: React.DragEvent, folderId: string | null): void => {
    if (!dragId) return
    if (folderId !== null && isDescendant(tree, dragId, folderId)) return
    e.preventDefault()
    setDropAt({ folderId })
  }
  const onDrop = (e: React.DragEvent): void => {
    e.preventDefault()
    e.stopPropagation()
    const id = dragId
    const at = dropAt
    clearDrag()
    if (!id || !at) return
    if ('id' in at) {
      const parentId = idx.parentOf.get(at.id) ?? null
      const index = (idx.indexOf.get(at.id) ?? 0) + (at.side === 'after' ? 1 : 0)
      void moveTreeNodes([id], parentId, index)
    } else {
      const children = at.folderId ? (idx.nodeOf.get(at.folderId)?.children ?? []) : tree
      void moveTreeNodes([id], at.folderId, children.length)
    }
  }

  const card = (node: TreeNode): JSX.Element => {
    const words = counts[node.id]?.words
    const drop = dropAt && 'id' in dropAt && dropAt.id === node.id ? dropAt.side : null
    const isEditing = editing === node.id
    return (
      <div
        key={node.id}
        className={[
          'board__card',
          node.id === activeDocId ? 'is-open' : '',
          dragId === node.id ? 'is-dragging' : '',
          drop ? `is-drop-${drop}` : ''
        ]
          .filter(Boolean)
          .join(' ')}
        draggable={!isEditing}
        onDragStart={(e) => {
          setDragId(node.id)
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData(NODE_DRAG, node.id)
        }}
        onDragOver={(e) => onCardOver(e, node)}
        onDrop={onDrop}
        onDragEnd={clearDrag}
      >
        <button
          type="button"
          className="board__card-title"
          title={t('board.open')}
          onClick={() => selectDocument(node.id)}
        >
          {node.title}
        </button>
        {isEditing ? (
          <textarea
            ref={draftRef}
            className="board__synopsis-input"
            value={draft}
            placeholder={t('board.synopsisPlaceholder')}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitEdit}
            onKeyDown={(e) => {
              // Leaving it by any key keeps the text.
              if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) commitEdit()
            }}
          />
        ) : (
          <div
            className={`board__synopsis${node.synopsis ? '' : ' is-empty'}`}
            role="button"
            tabIndex={0}
            title={t('board.editSynopsis')}
            onClick={() => startEdit(node)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') startEdit(node)
            }}
          >
            {node.synopsis || t('board.addSynopsis')}
          </div>
        )}
        <div className="board__card-foot">
          {words !== undefined && t('board.words', { n: nf.format(words) })}
        </div>
      </div>
    )
  }

  /** A folder's cards, then its subfolders as their own sections. */
  const section = (
    title: string,
    folderId: string | null,
    nodes: TreeNode[],
    depth: number
  ): JSX.Element => {
    const docs = nodes.filter((n) => n.type === 'document')
    const folders = nodes.filter((n) => n.type === 'folder')
    const isDrop = dropAt !== null && 'folderId' in dropAt && dropAt.folderId === folderId
    return (
      <section key={folderId ?? 'root'} className={`board__section board__section--d${Math.min(depth, 2)}`}>
        {(docs.length > 0 || depth > 0) && (
          <>
            <h3 className="board__heading">
              {title}
              <span className="board__heading-count">{docs.length}</span>
            </h3>
            <div
              className={`board__grid${isDrop ? ' is-drop' : ''}`}
              onDragOver={(e) => onSectionOver(e, folderId)}
              onDrop={onDrop}
            >
              {docs.map(card)}
              {docs.length === 0 && <div className="board__empty">{t('board.emptyFolder')}</div>}
            </div>
          </>
        )}
        {folders.map((f) => section(f.title, f.id, f.children, depth + 1))}
      </section>
    )
  }

  const hasDocs = useMemo(() => {
    const walk = (nodes: TreeNode[]): boolean =>
      nodes.some((n) => n.type === 'document' || walk(n.children))
    return walk(scope.nodes)
  }, [scope])

  return (
    <div className="board">
      <div className="board__bar">
        <span className="board__title" title={t('board.hint')}>
          <span className="board__crumb">{t('board.title')}</span>
          <Icon name="chevronRight" size={12} className="board__crumb-sep" />
          <span className="board__crumb-current">{scope.title}</span>
        </span>
        <button type="button" className="board__close" onClick={closeBoard}>
          <Icon name="x" size={13} />
          {t('board.close')}
        </button>
      </div>
      <div className="board__scroll" ref={scrollRef} onDragOver={(e) => dragId && e.preventDefault()}>
        {hasDocs ? (
          section(scope.title, scope.folderId, scope.nodes, 0)
        ) : (
          <div className="board__empty board__empty--page">{t('combined.empty')}</div>
        )}
      </div>
    </div>
  )
}
