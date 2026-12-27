import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { NodeType, TreeNode } from '@shared/project-types'
import { NEW_NODE_TITLE, useProject } from '@renderer/store'
import { canvasesWithPath, indexTree, isDescendant } from '@renderer/lib/tree'
import { ConfirmDialog } from '@renderer/components/common/ConfirmDialog'
import { DockActions } from '@renderer/components/Dock/dock-actions'
import { ExportDialog } from '@renderer/components/Export/ExportDialog'
import { getScrollPosition, persistScrollPositions, setScrollPosition } from '@renderer/components/Editor/scroll-memory'
import { registerFlusher } from '@renderer/lib/flush-registry'
import { useT } from '@renderer/lib/i18n'
import { workOf } from '@shared/card-types'
import { findOrPlace } from '@renderer/components/Cards/places'
import './file-tree.css'
import { Icon, type IconName } from '@renderer/components/common/Icon'

/** The tree's place among the scroll positions of the chapters. */
const TREE_SCROLL = '#tree'

const NODE_ICONS: Record<NodeType, IconName> = { folder: 'folder', document: 'file', canvas: 'canvas' }

type DropPos = 'before' | 'inside' | 'after'

/** Collapsed folders are remembered per project between launches. */
const collapsedKey = (projectPath: string): string => `book-editor.collapsed:${projectPath}`

function loadCollapsed(projectPath: string): Set<string> {
  try {
    const raw = localStorage.getItem(collapsedKey(projectPath))
    if (!raw) return new Set()
    const parsed = JSON.parse(raw) as unknown
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}
type PermanentTarget = { type: 'one'; id: string; title: string } | { type: 'all' }

export function FileTree(): JSX.Element {
  const t = useT()
  const {
    projectPath,
    manifest,
    activeDocId,
    selectDocument,
    openCanvas,
    createTreeNode,
    renameTreeNode,
    trashNodes,
    restoreFromTrash,
    deleteFromTrash,
    emptyTrash,
    moveTreeNode,
    duplicateTreeNode,
    showCombined,
    showBoard
  } = useProject()

  const tree = manifest?.tree ?? []
  const trash = manifest?.trash ?? []
  const idx = useMemo(() => indexTree(tree), [tree])

  const [collapsed, setCollapsed] = useState<Set<string>>(() => (projectPath ? loadCollapsed(projectPath) : new Set()))
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editValue, setEditValue] = useState('')
  const [menu, setMenu] = useState<{ x: number; y: number; nodeId: string } | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: string; pos: DropPos } | null>(null)
  const [confirmIds, setConfirmIds] = useState<string[] | null>(null)
  const [confirmPermanent, setConfirmPermanent] = useState<PermanentTarget | null>(null)
  // Multi-selection: the set of selected nodes + an anchor for Shift-click ranges.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [anchorId, setAnchorId] = useState<string | null>(null)
  const [trashOpen, setTrashOpen] = useState(false)
  // Nodes handed to the export dialog (null — dialog closed).
  const [exportIds, setExportIds] = useState<string[] | null>(null)

  const inputRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLUListElement>(null)

  // Flat order of visible (non-collapsed) nodes — for range selection.
  const visibleOrder = useMemo(() => {
    const out: string[] = []
    const walk = (nodes: TreeNode[]): void => {
      for (const n of nodes) {
        if (n.type === 'canvas') continue
        out.push(n.id)
        if (n.type === 'folder' && !collapsed.has(n.id) && n.children.length > 0) walk(n.children)
      }
    }
    walk(tree)
    return out
  }, [tree, collapsed])

  // Restore the collapsed folders of the project being opened. Not a frame
  // later: the list would be drawn open first, and lose its scroll position.
  const [collapsedOf, setCollapsedOf] = useState(projectPath)
  if (collapsedOf !== projectPath) {
    setCollapsedOf(projectPath)
    setCollapsed(projectPath ? loadCollapsed(projectPath) : new Set())
  }

  // The list stays where it was scrolled to: the panel is made anew each time
  // another tab is chosen, the side is shown again, or the app is started.
  const hasTree = manifest !== null
  const scrollOf = useRef<string | null>(null)
  useEffect(() => registerFlusher(persistScrollPositions), [])
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (!projectPath || !hasTree || !body) return
    body.scrollTop = getScrollPosition(projectPath, TREE_SCROLL)
    scrollOf.current = projectPath
    return () => {
      scrollOf.current = null
      persistScrollPositions()
    }
  }, [projectPath, hasTree])

  // Focus and select the text when entering rename mode.
  useEffect(() => {
    if (editingId) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [editingId])

  // Selection follows the open document (restore, switching).
  useEffect(() => {
    if (activeDocId) {
      setSelectedIds(new Set([activeDocId]))
      setAnchorId(activeDocId)
    }
  }, [activeDocId])

  // Close the context menu on outside click / Escape.
  useEffect(() => {
    if (!menu) return
    const close = (): void => setMenu(null)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setMenu(null)
    }
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [menu])

  // Keep the context menu inside the window: opened on a row near the bottom
  // edge it used to run off-screen, leaving its items unreachable. Measured
  // after paint, since the size depends on which items are rendered.
  useLayoutEffect(() => {
    const el = menuRef.current
    if (!menu || !el) return
    const margin = 6
    const { width, height } = el.getBoundingClientRect()
    const x = Math.max(margin, Math.min(menu.x, window.innerWidth - width - margin))
    // No room below — flip the menu above the cursor.
    const y =
      menu.y + height + margin > window.innerHeight
        ? Math.max(margin, menu.y - height)
        : menu.y
    if (x !== menu.x || y !== menu.y) setMenu({ ...menu, x, y })
  }, [menu])

  // Write-through persistence: an effect would race the load below and
  // overwrite the stored set with the empty initial one.
  const applyCollapsed = (next: Set<string>): void => {
    setCollapsed(next)
    if (!projectPath) return
    try {
      // Drop ids of folders that no longer exist, so the entry cannot grow forever.
      const ids = tree.length > 0 ? [...next].filter((id) => idx.nodeOf.has(id)) : [...next]
      localStorage.setItem(collapsedKey(projectPath), JSON.stringify(ids))
    } catch {
      /* localStorage unavailable — ignore */
    }
  }

  const toggleCollapse = (id: string): void => {
    const next = new Set(collapsed)
    next.has(id) ? next.delete(id) : next.add(id)
    applyCollapsed(next)
  }

  const expand = (id: string): void => {
    if (!collapsed.has(id)) return
    const next = new Set(collapsed)
    next.delete(id)
    applyCollapsed(next)
  }

  // --- Selection ---
  const selectOnly = (id: string): void => {
    setSelectedIds(new Set([id]))
    setAnchorId(id)
  }
  const toggleSelect = (id: string): void => {
    setSelectedIds((s) => {
      const next = new Set(s)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
    setAnchorId(id)
  }
  const selectRange = (id: string): void => {
    if (!anchorId) {
      selectOnly(id)
      return
    }
    const a = visibleOrder.indexOf(anchorId)
    const b = visibleOrder.indexOf(id)
    if (a === -1 || b === -1) {
      selectOnly(id)
      return
    }
    const [lo, hi] = a < b ? [a, b] : [b, a]
    setSelectedIds(new Set(visibleOrder.slice(lo, hi + 1)))
  }

  // --- Renaming ---
  const beginRename = (node: TreeNode): void => {
    setMenu(null)
    setEditingId(node.id)
    setEditValue(node.title)
  }
  const submitRename = (): void => {
    if (editingId) {
      const node = idx.nodeOf.get(editingId)
      const value = editValue.trim()
      if (node && value && value !== node.title) void renameTreeNode(editingId, value)
    }
    setEditingId(null)
  }
  const cancelRename = (): void => setEditingId(null)

  // --- Create / delete / duplicate ---
  const handleCreate = async (
    parentId: string | null,
    type: NodeType,
    index?: number
  ): Promise<void> => {
    setMenu(null)
    if (parentId) expand(parentId)
    const newId = await createTreeNode(parentId, type, index)
    if (newId) {
      selectOnly(newId)
      setEditingId(newId)
      setEditValue(t(NEW_NODE_TITLE[type]))
    }
  }

  /**
   * Where a new node goes relative to the current selection: right after the
   * selected document (same parent), at the end of a selected folder, or at
   * the end of the root when nothing is selected.
   */
  const createTargetFor = (nodeId: string | null): { parentId: string | null; index?: number } => {
    const node = nodeId ? idx.nodeOf.get(nodeId) : null
    if (!node) return { parentId: null }
    if (node.type === 'folder') return { parentId: node.id, index: node.children.length }
    return {
      parentId: idx.parentOf.get(node.id) ?? null,
      index: (idx.indexOf.get(node.id) ?? 0) + 1
    }
  }

  /** Create next to whatever is selected (toolbar buttons, Ctrl+N). */
  const createNearSelection = (type: NodeType): void => {
    const nodeId = anchorId ?? [...selectedIds][0] ?? activeDocId ?? null
    const { parentId, index } = createTargetFor(nodeId)
    void handleCreate(parentId, type, index)
  }
  // Deletion honors multi-selection: if the node is in a selection of >1, delete all.
  const requestDelete = (nodeId: string): void => {
    setMenu(null)
    const targets = selectedIds.has(nodeId) && selectedIds.size > 1 ? [...selectedIds] : [nodeId]
    setConfirmIds(targets)
  }
  const handleDuplicate = (node: TreeNode): void => {
    setMenu(null)
    void duplicateTreeNode(node.id)
  }
  // Export honors multi-selection, like deletion does.
  const requestExport = (nodeId: string): void => {
    setMenu(null)
    setExportIds(selectedIds.has(nodeId) && selectedIds.size > 1 ? [...selectedIds] : [nodeId])
  }

  /** Show a chapter on the canvas it is on, or put it on the book's one. */
  const showOnCanvas = (node: TreeNode): void => {
    setMenu(null)
    if (!projectPath) return
    void findOrPlace(projectPath, tree, { type: 'chapter', docId: node.id }, workOf(tree, node.id))
      .then((at) => at && openCanvas(at.canvasId, at.itemId))
      .catch(() => undefined)
  }

  const handleRowClick = (node: TreeNode, e: React.MouseEvent): void => {
    bodyRef.current?.focus()
    if (e.shiftKey) {
      selectRange(node.id)
      return
    }
    if (e.ctrlKey || e.metaKey) {
      toggleSelect(node.id)
      return
    }
    selectOnly(node.id)
    // Folders collapse only via the ▸/▾ twisty (see tree__twisty), not the whole row.
    if (node.type === 'document') selectDocument(node.id)
  }

  // Tree hotkeys (when the panel is focused).
  const onTreeKeyDown = (e: React.KeyboardEvent): void => {
    if (!manifest) return
    const primaryId = anchorId ?? [...selectedIds][0] ?? null
    const sel = primaryId ? idx.nodeOf.get(primaryId) : null

    if (e.key === 'F2' && sel) {
      e.preventDefault()
      beginRename(sel)
    } else if (e.key === 'Delete' && selectedIds.size > 0) {
      e.preventDefault()
      setConfirmIds([...selectedIds])
    } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyN') {
      // e.code, not e.key — independent of the keyboard layout.
      e.preventDefault()
      createNearSelection(e.shiftKey ? 'folder' : 'document')
    }
  }

  // --- Drag & drop (single node) ---
  const clearDrag = (): void => {
    setDragId(null)
    setDropTarget(null)
  }
  const onDragStart = (e: React.DragEvent, node: TreeNode): void => {
    if (!selectedIds.has(node.id)) selectOnly(node.id)
    setDragId(node.id)
    e.dataTransfer.effectAllowed = 'move'
    // A private type: as text/plain, a row dropped into the editor by accident
    // would paste the node id into the chapter. The move itself uses dragId.
    e.dataTransfer.setData('application/x-leditor-node', node.id)
  }
  const onDragOver = (e: React.DragEvent, node: TreeNode): void => {
    if (!dragId || dragId === node.id) return
    if (isDescendant(tree, dragId, node.id)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const rect = e.currentTarget.getBoundingClientRect()
    const ratio = (e.clientY - rect.top) / rect.height
    let pos: DropPos
    if (node.type === 'folder') {
      pos = ratio < 0.3 ? 'before' : ratio > 0.7 ? 'after' : 'inside'
    } else {
      pos = ratio < 0.5 ? 'before' : 'after'
    }
    setDropTarget({ id: node.id, pos })
  }
  const onRowDrop = (e: React.DragEvent, node: TreeNode): void => {
    // Not a tree node (a panel tab, say): leave the drop to whoever wants it.
    if (!dragId) return
    e.preventDefault()
    e.stopPropagation()
    const dt = dropTarget
    const draggedId = dragId
    clearDrag()
    if (!draggedId || !dt || draggedId === node.id) return
    if (isDescendant(tree, draggedId, node.id)) return

    let parentId: string | null
    let index: number
    if (dt.pos === 'inside') {
      parentId = node.id
      index = node.children.length
      expand(node.id)
    } else {
      parentId = idx.parentOf.get(node.id) ?? null
      const targetIndex = idx.indexOf.get(node.id) ?? 0
      index = dt.pos === 'before' ? targetIndex : targetIndex + 1
    }
    void moveTreeNode(draggedId, parentId, index)
  }
  // Drop on the empty panel area — append to the root.
  const onRootDrop = (e: React.DragEvent): void => {
    if (!dragId) return
    e.preventDefault()
    const draggedId = dragId
    clearDrag()
    if (draggedId) void moveTreeNode(draggedId, null, tree.length)
  }

  const renderNode = (node: TreeNode, depth: number): JSX.Element | null => {
    // Reached by the tab above the text: a canvas is no chapter.
    if (node.type === 'canvas') return null
    const isFolder = node.type === 'folder'
    const isCollapsed = collapsed.has(node.id)
    const isEditing = editingId === node.id
    const isActive = node.id === activeDocId
    const isSelected = selectedIds.has(node.id)
    const drop = dropTarget && dropTarget.id === node.id ? dropTarget.pos : null

    const rowClass = [
      'tree__row',
      `tree__row--${node.type}`,
      isSelected ? 'is-selected' : '',
      isActive ? 'is-open' : '',
      dragId === node.id ? 'is-dragging' : '',
      drop ? `is-drop-${drop}` : ''
    ]
      .filter(Boolean)
      .join(' ')

    return (
      <li className="tree__item" key={node.id}>
        <div
          className={rowClass}
          style={{ paddingLeft: 6 + depth * 15 }}
          draggable={!isEditing}
          onClick={(e) => !isEditing && handleRowClick(node, e)}
          onDoubleClick={() => beginRename(node)}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
            if (!selectedIds.has(node.id)) selectOnly(node.id)
            setMenu({ x: e.clientX, y: e.clientY, nodeId: node.id })
          }}
          onDragStart={(e) => onDragStart(e, node)}
          onDragOver={(e) => onDragOver(e, node)}
          onDrop={(e) => onRowDrop(e, node)}
          onDragEnd={clearDrag}
        >
          <span className="tree__twisty" onClick={(e) => { e.stopPropagation(); toggleCollapse(node.id) }}>
            {isFolder && <Icon name={isCollapsed ? 'chevronRight' : 'chevronDown'} size={12} />}
          </span>
          <Icon name={NODE_ICONS[node.type]} size={14} className="tree__icon" />
          {isEditing ? (
            <input
              ref={inputRef}
              className="tree__input"
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitRename()
                else if (e.key === 'Escape') cancelRename()
              }}
              onBlur={submitRename}
            />
          ) : (
            <span className="tree__label" title={node.synopsis || undefined}>
              {node.title}
            </span>
          )}
        </div>
        {isFolder && !isCollapsed && node.children.length > 0 && (
          <ul className="tree__children">{node.children.map((c) => renderNode(c, depth + 1))}</ul>
        )}
      </li>
    )
  }

  const menuNode = menu ? idx.nodeOf.get(menu.nodeId) : null
  const deleteCount = menu && selectedIds.has(menu.nodeId) ? selectedIds.size : 1
  const hasCanvas = useMemo(() => canvasesWithPath(tree).length > 0, [tree])
  const confirmTitle =
    confirmIds && confirmIds.length === 1 ? idx.nodeOf.get(confirmIds[0])?.title ?? '' : ''

  return (
    <div className="tree">
      {manifest && (
        <DockActions>
          <div className="tree__actions">
            <button
              type="button"
              className="panel__action"
              title={t('tree.newDocBtn')}
              onClick={() => createNearSelection('document')}
            >
              <IconFilePlus />
            </button>
            <button
              type="button"
              className="panel__action"
              title={t('tree.newFolderBtn')}
              onClick={() => createNearSelection('folder')}
            >
              <IconFolderPlus />
            </button>
          </div>
        </DockActions>
      )}

      {manifest ? (
        <div
          className="tree__body"
          ref={bodyRef}
          onScroll={(e) => {
            if (scrollOf.current) setScrollPosition(scrollOf.current, TREE_SCROLL, e.currentTarget.scrollTop)
          }}
          tabIndex={0}
          onKeyDown={onTreeKeyDown}
          onDragOver={(e) => {
            if (dragId) e.preventDefault()
          }}
          onDrop={onRootDrop}
        >
          {tree.some((n) => n.type !== 'canvas') ? (
            <ul className="tree__root">{tree.map((node) => renderNode(node, 0))}</ul>
          ) : (
            <div className="tree__empty">{t('tree.empty')}</div>
          )}
        </div>
      ) : (
        <div className="tree__empty">{t('tree.notOpen')}</div>
      )}

      {/* Trash: deleted nodes available for restoration. */}
      {manifest && (
        <div className="trash">
          <button
            type="button"
            className="trash__header"
            onClick={() => setTrashOpen((o) => !o)}
          >
            <Icon name={trashOpen ? 'chevronDown' : 'chevronRight'} size={12} className="trash__twisty" />
            <Icon name="trash" size={13} className="trash__icon" />
            <span className="trash__title">{t('tree.trash')}</span>
            {trash.length > 0 && <span className="trash__count">{trash.length}</span>}
          </button>
          {trashOpen && (
            <div className="trash__body">
              {trash.length === 0 ? (
                <div className="trash__empty">{t('tree.trashEmpty')}</div>
              ) : (
                <>
                  <ul className="trash__list">
                    {trash.map((item) => (
                      <li className="trash__item" key={item.node.id}>
                        <Icon name={NODE_ICONS[item.node.type]} size={14} className="tree__icon" />
                        <span className="trash__label" title={item.node.title}>
                          {item.node.title}
                        </span>
                        <button
                          type="button"
                          className="trash__act"
                          title={t('tree.restore')}
                          onClick={() => void restoreFromTrash(item.node.id)}
                        >
                          <Icon name="undo" size={13} />
                        </button>
                        <button
                          type="button"
                          className="trash__act trash__act--danger"
                          title={t('tree.deleteForever')}
                          onClick={() =>
                            setConfirmPermanent({ type: 'one', id: item.node.id, title: item.node.title })
                          }
                        >
                          <Icon name="trash" size={13} />
                        </button>
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    className="trash__clear"
                    onClick={() => setConfirmPermanent({ type: 'all' })}
                  >
                    {t('tree.emptyTrash')}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {menu && menuNode && (
        <ul
          ref={menuRef}
          className="ctx"
          style={{ left: menu.x, top: menu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          {deleteCount === 1 && (
            <>
              {/* A folder receives new children; a document gets siblings next to it. */}
              <li
                className="ctx__item"
                onClick={() => {
                  const { parentId, index } = createTargetFor(menuNode.id)
                  void handleCreate(parentId, 'document', index)
                }}
              >
                {t('tree.newDocument')}
              </li>
              <li
                className="ctx__item"
                onClick={() => {
                  const { parentId, index } = createTargetFor(menuNode.id)
                  void handleCreate(parentId, 'folder', index)
                }}
              >
                {t('tree.newFolder')}
              </li>
              {menuNode.type === 'document' && hasCanvas && (
                <li className="ctx__item" onClick={() => showOnCanvas(menuNode)}>
                  {t('tree.onCanvas')}
                </li>
              )}
              {menuNode.type === 'folder' && (
                <li
                  className="ctx__item"
                  onClick={() => {
                    setMenu(null)
                    showCombined({ type: 'folder', id: menuNode.id })
                  }}
                >
                  {t('tree.showCombined')}
                </li>
              )}
              {menuNode.type === 'folder' && (
                <li
                  className="ctx__item"
                  onClick={() => {
                    setMenu(null)
                    showBoard({ type: 'folder', id: menuNode.id })
                  }}
                >
                  {t('tree.showBoard')}
                </li>
              )}
              <li className="ctx__sep" />
              <li className="ctx__item" onClick={() => beginRename(menuNode)}>
                {t('tree.rename')}
              </li>
              <li className="ctx__item" onClick={() => handleDuplicate(menuNode)}>
                {t('tree.duplicate')}
              </li>
              <li className="ctx__sep" />
            </>
          )}
          <li className="ctx__item" onClick={() => requestExport(menuNode.id)}>
            {deleteCount > 1 ? t('tree.exportN', { n: deleteCount }) : t('tree.export')}
          </li>
          <li className="ctx__sep" />
          <li className="ctx__item ctx__item--danger" onClick={() => requestDelete(menuNode.id)}>
            {deleteCount > 1 ? t('tree.deleteN', { n: deleteCount }) : t('tree.delete')}
          </li>
        </ul>
      )}

      {exportIds && (
        <ExportDialog selectionIds={exportIds} onClose={() => setExportIds(null)} />
      )}

      {confirmIds && (
        <ConfirmDialog
          title={t('tree.deleteTitle')}
          message={
            confirmIds.length === 1
              ? t('tree.moveToTrashOne', { title: confirmTitle })
              : t('tree.moveToTrashMany', { n: confirmIds.length })
          }
          confirmLabel={t('tree.toTrash')}
          danger
          onConfirm={() => {
            void trashNodes(confirmIds)
            setSelectedIds(new Set())
            setAnchorId(null)
            setConfirmIds(null)
          }}
          onCancel={() => setConfirmIds(null)}
        />
      )}

      {confirmPermanent && (
        <ConfirmDialog
          title={t('tree.deleteForever')}
          message={
            confirmPermanent.type === 'all'
              ? t('tree.emptyTrashConfirm')
              : t('tree.deleteForeverConfirm', { title: confirmPermanent.title })
          }
          confirmLabel={t('tree.deleteForever')}
          danger
          onConfirm={() => {
            if (confirmPermanent.type === 'all') void emptyTrash()
            else void deleteFromTrash(confirmPermanent.id)
            setConfirmPermanent(null)
          }}
          onCancel={() => setConfirmPermanent(null)}
        />
      )}
    </div>
  )
}

const iconProps = {
  width: 15,
  height: 15,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const
}

function IconFilePlus(): JSX.Element {
  return (
    <svg {...iconProps} aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <path d="M12 18v-6" />
      <path d="M9 15h6" />
    </svg>
  )
}

function IconFolderPlus(): JSX.Element {
  return (
    <svg {...iconProps} aria-hidden="true">
      <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z" />
      <path d="M12 11v6" />
      <path d="M9 14h6" />
    </svg>
  )
}
