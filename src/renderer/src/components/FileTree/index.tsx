import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { NodeType, TreeNode } from '@shared/project-types'
import { NEW_NODE_TITLE, useProject, useUi } from '@renderer/store'
import { canvasesWithPath, indexTree } from '@renderer/lib/tree'
import { ConfirmDialog } from '@renderer/components/common/ConfirmDialog'
import { DockActions } from '@renderer/components/Dock/dock-actions'
import { StatsDialog } from '@renderer/components/Stats/StatsDialog'
import { ExportDialog } from '@renderer/components/Export/ExportDialog'
import { getScrollPosition, persistScrollPositions, setScrollPosition } from '@renderer/components/Editor/scroll-memory'
import { registerFlusher } from '@renderer/lib/flush-registry'
import { useT } from '@renderer/lib/i18n'
import { workOf } from '@shared/card-types'
import { findOrPlace } from '@renderer/components/Cards/places'
import { opensBeside } from '@renderer/store/panes'
import { CHAPTER_DRAG, NODE_DRAG } from '@renderer/lib/chapter-drag'
import { useDragScroll } from '@renderer/lib/drag-scroll'
import './file-tree.css'
import { pressedKey } from '@renderer/lib/focus-trap'
import { Icon } from '@renderer/components/common/Icon'
import { MoveDialog } from './MoveDialog'
import { NODE_ICONS } from './node-icons'

/** The tree's place among the scroll positions of the chapters. */
const TREE_SCROLL = '#tree'

/** How long a drag rests on a closed folder before it opens, ms. */
const SPRING_OPEN = 600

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

export function FileTree(): JSX.Element {
  const t = useT()
  const {
    projectPath,
    manifest,
    activeDocId,
    layout,
    selectDocument,
    openBesidePane,
    openCanvas,
    createTreeNode,
    renameTreeNode,
    trashNodes,
    moveTreeNodes,
    duplicateTreeNode,
    showCombined,
    showBoard
  } = useProject()
  const { openVersions } = useUi()

  const tree = useMemo(() => manifest?.tree ?? [], [manifest])
  const idx = useMemo(() => indexTree(tree), [tree])

  const [collapsed, setCollapsed] = useState<Set<string>>(() => (projectPath ? loadCollapsed(projectPath) : new Set()))
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editValue, setEditValue] = useState('')
  const [menu, setMenu] = useState<{ x: number; y: number; nodeId: string | null } | null>(null)
  /** What is being dragged: a row, or the whole selection it is in. */
  const [dragIds, setDragIds] = useState<ReadonlySet<string> | null>(null)
  const [dropTarget, setDropTargetState] = useState<{ id: string; pos: DropPos } | null>(null)
  // The same place again is no change: it is told many times a second.
  const setDropTarget = useCallback((next: { id: string; pos: DropPos } | null): void => {
    setDropTargetState((now) => (now?.id === next?.id && now?.pos === next?.pos ? now : next))
  }, [])
  const [confirmIds, setConfirmIds] = useState<string[] | null>(null)
  // Multi-selection: the set of selected nodes + an anchor for Shift-click ranges.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [anchorId, setAnchorId] = useState<string | null>(null)
  // Nodes handed to the export dialog (null — dialog closed).
  const [exportIds, setExportIds] = useState<string[] | null>(null)
  // Nodes to be moved, while their new folder is being chosen.
  const [moveIds, setMoveIds] = useState<string[] | null>(null)
  // Nodes whose statistics are shown (null — dialog closed).
  const [statsIds, setStatsIds] = useState<string[] | null>(null)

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
    if (!next.delete(id)) next.add(id)
    applyCollapsed(next)
  }

  const expand = (id: string): void => {
    if (!collapsed.has(id)) return
    const next = new Set(collapsed)
    next.delete(id)
    applyCollapsed(next)
  }

  // The list scrolls under a drag, and a closed folder opens to be looked into.
  useDragScroll(bodyRef, dragIds !== null)
  const expandRef = useRef(expand)
  expandRef.current = expand
  const springId = dropTarget?.pos === 'inside' && collapsed.has(dropTarget.id) ? dropTarget.id : null
  useEffect(() => {
    if (!springId) return
    const timer = window.setTimeout(() => expandRef.current(springId), SPRING_OPEN)
    return () => window.clearTimeout(timer)
  }, [springId])

  // --- Selection ---
  const selectOnly = (id: string): void => {
    setSelectedIds(new Set([id]))
    setAnchorId(id)
  }
  const toggleSelect = (id: string): void => {
    setSelectedIds((s) => {
      const next = new Set(s)
      if (!next.delete(id)) next.add(id)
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
  /** What a menu entry acts on: the whole selection, when the node is in one. */
  const targetsOf = (nodeId: string): string[] =>
    selectedIds.has(nodeId) && selectedIds.size > 1
      ? [...idx.nodeOf.keys()].filter((id) => selectedIds.has(id))
      : [nodeId]
  const requestDelete = (nodeId: string): void => {
    setMenu(null)
    setConfirmIds(targetsOf(nodeId))
  }
  const handleDuplicate = (node: TreeNode): void => {
    setMenu(null)
    void duplicateTreeNode(node.id)
  }
  const requestExport = (nodeId: string): void => {
    setMenu(null)
    setExportIds(targetsOf(nodeId))
  }

  const requestMove = (nodeId: string): void => {
    setMenu(null)
    setMoveIds(targetsOf(nodeId))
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

  /** The row the arrows are on: the end of a selection made with Shift. */
  const cursorRef = useRef<string | null>(null)
  /** Arrows, Home, End and Enter in the tree; false when the key means nothing there. */
  const moveByKey = (key: string, extend: boolean): boolean => {
    const cursor = cursorRef.current
    const at = visibleOrder.indexOf(cursor && selectedIds.has(cursor) ? cursor : (anchorId ?? activeDocId ?? ''))
    const node = at >= 0 ? idx.nodeOf.get(visibleOrder[at]) : undefined
    const go = (id: string | null | undefined): true => {
      if (!id) return true
      cursorRef.current = id
      if (extend) selectRange(id)
      else selectOnly(id)
      document.getElementById(`tree-${id}`)?.querySelector('.tree__row')?.scrollIntoView({ block: 'nearest' })
      return true
    }
    const isFolder = node?.type === 'folder'
    const closed = node ? collapsed.has(node.id) : false
    switch (key) {
      case 'ArrowDown':
        return go(visibleOrder[at + 1])
      case 'ArrowUp':
        return go(visibleOrder[at < 0 ? visibleOrder.length - 1 : at - 1])
      case 'Home':
        return go(visibleOrder[0])
      case 'End':
        return go(visibleOrder[visibleOrder.length - 1])
      case 'ArrowRight':
        if (!node || !isFolder) return true
        if (closed) toggleCollapse(node.id)
        else if (node.children.length > 0) go(visibleOrder[at + 1])
        return true
      case 'ArrowLeft':
        if (!node) return true
        if (isFolder && !closed) toggleCollapse(node.id)
        else go(idx.parentOf.get(node.id))
        return true
      case 'Enter':
        if (!node) return false
        if (isFolder) toggleCollapse(node.id)
        else selectDocument(node.id)
        return true
      default:
        return false
    }
  }

  // Tree hotkeys (when the panel is focused).
  const onTreeKeyDown = (e: React.KeyboardEvent): void => {
    // While a name is being typed the keys belong to it.
    if (!manifest || e.target instanceof HTMLInputElement) return
    const primaryId = anchorId ?? [...selectedIds][0] ?? null
    const sel = primaryId ? idx.nodeOf.get(primaryId) : null

    if (e.key === 'F2' && sel) {
      e.preventDefault()
      beginRename(sel)
    } else if (e.key === 'Delete' && selectedIds.size > 0) {
      e.preventDefault()
      setConfirmIds([...selectedIds])
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && moveByKey(e.key, e.shiftKey)) {
      e.preventDefault()
    } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyN') {
      // e.code, not e.key — independent of the keyboard layout.
      e.preventDefault()
      createNearSelection(e.shiftKey ? 'folder' : 'document')
    }
  }

  // --- Drag & drop ---
  const clearDrag = (): void => {
    setDragIds(null)
    setDropTarget(null)
  }
  const onDragStart = (e: React.DragEvent, node: TreeNode): void => {
    if (!selectedIds.has(node.id)) selectOnly(node.id)
    const ids = targetsOf(node.id)
    setDragIds(new Set(ids))
    e.dataTransfer.effectAllowed = 'move'
    // A private type: as text/plain, a row dropped into the editor by accident
    // would paste the node id into the chapter. The move itself uses dragIds.
    e.dataTransfer.setData(NODE_DRAG, ids.join('\n'))
    if (node.type === 'document') e.dataTransfer.setData(CHAPTER_DRAG, node.id)
    if (ids.length > 1) setDragLabel(e.dataTransfer, node.title, ids.length)
  }
  /** Where a drag over a row would drop, or null where it cannot. */
  const dropAt = (e: React.DragEvent, node: TreeNode): DropPos | null => {
    if (!dragIds) return null
    // Not into what is dragged, nor anywhere inside it.
    for (let up = idx.parentOf.get(node.id) ?? null; up; up = idx.parentOf.get(up) ?? null) {
      if (dragIds.has(up)) return null
    }
    const own = dragIds.has(node.id)
    // Beside one of several dragged rows: the others gather around it.
    if (own && dragIds.size === 1) return null
    const rect = e.currentTarget.getBoundingClientRect()
    const ratio = (e.clientY - rect.top) / rect.height
    if (node.type === 'folder' && !own) return ratio < 0.3 ? 'before' : ratio > 0.7 ? 'after' : 'inside'
    return ratio < 0.5 ? 'before' : 'after'
  }
  const onDragOver = (e: React.DragEvent, node: TreeNode): void => {
    if (!dragIds) return
    const pos = dropAt(e, node)
    setDropTarget(pos && { id: node.id, pos })
    e.stopPropagation()
    if (!pos) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
  }
  const onRowDrop = (e: React.DragEvent, node: TreeNode): void => {
    // Not a tree node (a panel tab, say): leave the drop to whoever wants it.
    if (!dragIds) return
    e.preventDefault()
    e.stopPropagation()
    const pos = dropAt(e, node)
    const ids = [...dragIds]
    clearDrag()
    if (!pos) return
    if (pos === 'inside') {
      expand(node.id)
      void moveTreeNodes(ids, node.id, node.children.length)
    } else {
      const index = idx.indexOf.get(node.id) ?? 0
      void moveTreeNodes(ids, idx.parentOf.get(node.id) ?? null, pos === 'before' ? index : index + 1)
    }
  }
  // Drop on the empty panel area — append to the root.
  const onRootDrop = (e: React.DragEvent): void => {
    if (!dragIds) return
    e.preventDefault()
    const ids = [...dragIds]
    clearDrag()
    void moveTreeNodes(ids, null, tree.length)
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
      dragIds?.has(node.id) ? 'is-dragging' : '',
      drop ? `is-drop-${drop}` : ''
    ]
      .filter(Boolean)
      .join(' ')

    return (
      <li
        className="tree__item"
        key={node.id}
        id={`tree-${node.id}`}
        role="treeitem"
        aria-label={node.title}
        aria-level={depth + 1}
        aria-selected={isSelected}
        aria-expanded={isFolder ? !isCollapsed : undefined}
      >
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
                // Enter that picks a word in an input method is not ours.
                if (e.nativeEvent.isComposing) return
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
          <ul className="tree__children" role="group">{node.children.map((c) => renderNode(c, depth + 1))}</ul>
        )}
      </li>
    )
  }

  const isOpen = (id: string): boolean => layout.panes.some((p) => p.docId === id)
  const menuNode = menu?.nodeId ? idx.nodeOf.get(menu.nodeId) : null
  const deleteCount = menuNode && selectedIds.has(menuNode.id) ? selectedIds.size : 1
  const countOf = (label: string): string => (deleteCount > 1 ? `${label} (${deleteCount})` : label)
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
          role="tree"
          aria-label={manifest.title}
          aria-multiselectable="true"
          aria-activedescendant={anchorId ? `tree-${anchorId}` : undefined}
          onKeyDown={onTreeKeyDown}
          onDragOver={(e) => {
            if (!dragIds) return
            e.preventDefault()
            // Below the rows: to the end of the book.
            if (!(e.target as Element).closest('.tree__row')) setDropTarget(null)
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null)
          }}
          onDrop={onRootDrop}
          // Beside the rows: a new chapter or folder at the end of the book.
          onContextMenu={(e) => {
            e.preventDefault()
            // By the keyboard (Shift+F10): the menu of the chapter one is at.
            const at = pressedKey() ? (anchorId ?? activeDocId ?? null) : null
            const row = at && document.getElementById(`tree-${at}`)?.getBoundingClientRect()
            if (row) setMenu({ x: row.left + 24, y: row.top + 26, nodeId: at })
            else setMenu({ x: e.clientX, y: e.clientY, nodeId: null })
          }}
        >
          {tree.some((n) => n.type !== 'canvas') ? (
            <ul className="tree__root" role="none">{tree.map((node) => renderNode(node, 0))}</ul>
          ) : (
            <div className="tree__empty">{t('tree.empty')}</div>
          )}
        </div>
      ) : (
        <div className="tree__empty">{t('tree.notOpen')}</div>
      )}

      {/* Outside the panel: its zoom would move a menu placed by the pointer. */}
      {menu && menu.nodeId === null && createPortal(
        <ul ref={menuRef} className="ctx" role="menu" style={{ left: menu.x, top: menu.y }} onClick={(e) => e.stopPropagation()}>
          <li role="menuitem" tabIndex={-1} className="ctx__item" onClick={() => void handleCreate(null, 'document')}>
            {t('tree.newDocument')}
          </li>
          <li role="menuitem" tabIndex={-1} className="ctx__item" onClick={() => void handleCreate(null, 'folder')}>
            {t('tree.newFolder')}
          </li>
        </ul>,
        document.body
      )}

      {menu && menuNode && createPortal(
        <ul
          ref={menuRef}
          className="ctx"
          role="menu"
          style={{ left: menu.x, top: menu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          {deleteCount === 1 && (
            <>
              {/* A folder receives new children; a document gets siblings next to it. */}
              <li
                role="menuitem"
                tabIndex={-1}
                className="ctx__item"
                onClick={() => {
                  const { parentId, index } = createTargetFor(menuNode.id)
                  void handleCreate(parentId, 'document', index)
                }}
              >
                {t('tree.newDocument')}
              </li>
              <li
                role="menuitem"
                tabIndex={-1}
                className="ctx__item"
                onClick={() => {
                  const { parentId, index } = createTargetFor(menuNode.id)
                  void handleCreate(parentId, 'folder', index)
                }}
              >
                {t('tree.newFolder')}
              </li>
              {menuNode.type === 'document' && activeDocId && opensBeside(layout, menuNode.id) && !isOpen(menuNode.id) && (
                <li
                  role="menuitem"
                  tabIndex={-1}
                  className="ctx__item"
                  onClick={() => {
                    setMenu(null)
                    openBesidePane(menuNode.id)
                  }}
                >
                  {t('tree.openBeside')}
                </li>
              )}
              {menuNode.type === 'document' && hasCanvas && (
                <li role="menuitem" tabIndex={-1} className="ctx__item" onClick={() => showOnCanvas(menuNode)}>
                  {t('tree.onCanvas')}
                </li>
              )}
              {menuNode.type === 'folder' && (
                <li
                  role="menuitem"
                  tabIndex={-1}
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
                  role="menuitem"
                  tabIndex={-1}
                  className="ctx__item"
                  onClick={() => {
                    setMenu(null)
                    showBoard({ type: 'folder', id: menuNode.id })
                  }}
                >
                  {t('tree.showBoard')}
                </li>
              )}
              {menuNode.type === 'document' && (
                <li
                  role="menuitem"
                  tabIndex={-1}
                  className="ctx__item"
                  onClick={() => {
                    setMenu(null)
                    openVersions(menuNode.id)
                  }}
                >
                  {t('versions.menu')}
                </li>
              )}
              <li className="ctx__sep" role="separator" />
              <li role="menuitem" tabIndex={-1} className="ctx__item" onClick={() => beginRename(menuNode)}>
                {t('tree.rename')}
              </li>
              <li role="menuitem" tabIndex={-1} className="ctx__item" onClick={() => handleDuplicate(menuNode)}>
                {t('tree.duplicate')}
              </li>
              <li className="ctx__sep" role="separator" />
            </>
          )}
          {deleteCount > 1 && (
            <li
              role="menuitem"
              tabIndex={-1}
              className="ctx__item"
              onClick={() => {
                setMenu(null)
                showCombined({ type: 'picked', ids: targetsOf(menuNode.id) })
              }}
            >
              {countOf(t('combined.title'))}
            </li>
          )}
          <li role="menuitem" tabIndex={-1} className="ctx__item" onClick={() => requestMove(menuNode.id)}>
            {deleteCount > 1 ? t('tree.moveToN', { n: deleteCount }) : t('tree.moveTo')}
          </li>
          <li
            role="menuitem"
            tabIndex={-1}
            className="ctx__item"
            onClick={() => {
              setMenu(null)
              setStatsIds(targetsOf(menuNode.id))
            }}
          >
            {countOf(t('stats.title'))}
          </li>
          <li role="menuitem" tabIndex={-1} className="ctx__item" onClick={() => requestExport(menuNode.id)}>
            {deleteCount > 1 ? t('tree.exportN', { n: deleteCount }) : t('tree.export')}
          </li>
          <li className="ctx__sep" role="separator" />
          <li role="menuitem" tabIndex={-1} className="ctx__item ctx__item--danger" onClick={() => requestDelete(menuNode.id)}>
            {deleteCount > 1 ? t('tree.deleteN', { n: deleteCount }) : t('tree.delete')}
          </li>
        </ul>,
        document.body
      )}

      {exportIds && createPortal(
        <ExportDialog selectionIds={exportIds} onClose={() => setExportIds(null)} />,
        document.body
      )}

      {moveIds && createPortal(
        <MoveDialog
          tree={tree}
          ids={moveIds}
          onMove={(folderId) => {
            setMoveIds(null)
            const end = folderId ? (idx.nodeOf.get(folderId)?.children.length ?? 0) : tree.length
            void moveTreeNodes(moveIds, folderId, end)
          }}
          onClose={() => setMoveIds(null)}
        />,
        document.body
      )}

      {statsIds && createPortal(<StatsDialog only={statsIds} onClose={() => setStatsIds(null)} />, document.body)}

      {confirmIds && createPortal(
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
        />,
        document.body
      )}
    </div>
  )
}

/** Several rows are dragged as one label: the row taken, and how many there are. */
function setDragLabel(data: DataTransfer, title: string, count: number): void {
  const label = document.createElement('div')
  label.className = 'tree-drag'
  const name = document.createElement('span')
  name.className = 'tree-drag__name'
  name.textContent = title
  const badge = document.createElement('span')
  badge.className = 'tree-drag__count'
  badge.textContent = String(count)
  label.append(name, badge)
  document.body.append(label)
  data.setDragImage(label, -12, -8)
  // Its picture is taken when the drag begins.
  window.setTimeout(() => label.remove())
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
