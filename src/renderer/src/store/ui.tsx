import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'

/**
 * Side-panel width limits (px). Both sides share the range: any panel can be
 * docked on either side, and the assistant needs the room on the left too.
 */
export const PANEL_LIMITS = {
  left: { min: 180, max: 560, default: 280 },
  right: { min: 180, max: 560, default: 360 }
} as const

/** A panel that can be docked on either side of the editor. */
export type PanelId = 'project' | 'search' | 'chat' | 'notes'
export type DockSide = 'left' | 'right'

export const ALL_PANELS: readonly PanelId[] = ['project', 'search', 'chat', 'notes']

/** Which panels sit on each side, in tab order, and which one is shown. */
export interface DockLayout {
  left: PanelId[]
  right: PanelId[]
  active: { left: PanelId | null; right: PanelId | null }
}

const DEFAULT_DOCK: DockLayout = {
  left: ['project', 'search'],
  right: ['chat', 'notes'],
  active: { left: 'project', right: 'chat' }
}

/** Window layout (panel widths, collapsing, docking) — stored locally. */
interface UiState {
  leftWidth: number
  rightWidth: number
  leftCollapsed: boolean
  rightCollapsed: boolean
  dock: DockLayout
}

/** App-level dialogs (opened from the toolbar, the command palette, shortcuts). */
export type DialogKind = 'settings' | 'backups' | 'export' | 'stats' | 'shortcuts'

/** Command palette mode: actions, or jump to a chapter. */
export type PaletteMode = 'commands' | 'files'

/**
 * A search hit to show once its chapter is loaded: the editor opens its find
 * bar with the query and selects the n-th match.
 */
export interface PendingFind {
  docId: string
  query: string
  caseSensitive: boolean
  index: number
}

interface UiContextValue extends UiState {
  /** Focus mode: editor only, no panels or toolbar. */
  focusMode: boolean
  resizeLeft: (deltaX: number) => void
  resizeRight: (deltaX: number) => void
  toggleLeft: () => void
  toggleRight: () => void
  toggleFocus: () => void
  setFocus: (value: boolean) => void
  dialog: DialogKind | null
  openDialog: (kind: DialogKind) => void
  closeDialog: () => void
  palette: PaletteMode | null
  openPalette: (mode: PaletteMode) => void
  closePalette: () => void
  /** Show a panel: select its tab and open its side if it is collapsed. */
  activatePanel: (id: PanelId) => void
  /** Move a panel to a side, at a tab index (the end when omitted), and show it. */
  movePanel: (id: PanelId, side: DockSide, index?: number) => void
  /** The panel tab being dragged (edge drop zones show while it is set). */
  panelDrag: PanelId | null
  setPanelDrag: (id: PanelId | null) => void
  /** Show the project search (opens its side) and focus its field. */
  showSearch: () => void
  /** Bumped by showSearch: the search field focuses itself when it changes. */
  searchFocusTick: number
  pendingFind: PendingFind | null
  setPendingFind: (find: PendingFind | null) => void
}

const STORAGE_KEY = 'book-editor.ui'
/** Tab of the right panel before docking existed (read once to migrate). */
const LEGACY_RIGHT_TAB_KEY = 'book-editor.rightTab'

const DEFAULT_STATE: UiState = {
  leftWidth: PANEL_LIMITS.left.default,
  rightWidth: PANEL_LIMITS.right.default,
  leftCollapsed: false,
  rightCollapsed: false,
  dock: DEFAULT_DOCK
}

/** A stored layout, if it places every panel exactly once; else the default. */
function loadDock(raw: unknown): DockLayout {
  const legacyNotes = localStorage.getItem(LEGACY_RIGHT_TAB_KEY) === 'notes'
  const fallback: DockLayout = legacyNotes
    ? { ...DEFAULT_DOCK, active: { ...DEFAULT_DOCK.active, right: 'notes' } }
    : DEFAULT_DOCK
  if (!raw || typeof raw !== 'object') return fallback
  const d = raw as Partial<DockLayout>
  const side = (v: unknown): PanelId[] | null =>
    Array.isArray(v) && v.every((id) => ALL_PANELS.includes(id)) ? (v as PanelId[]) : null
  const left = side(d.left)
  const right = side(d.right)
  if (!left || !right) return fallback
  const all = [...left, ...right]
  if (all.length !== ALL_PANELS.length || new Set(all).size !== all.length) return fallback
  const pick = (ids: PanelId[], v: unknown): PanelId | null =>
    ids.includes(v as PanelId) ? (v as PanelId) : (ids[0] ?? null)
  return {
    left,
    right,
    active: { left: pick(left, d.active?.left), right: pick(right, d.active?.right) }
  }
}

function sideOf(dock: DockLayout, id: PanelId): DockSide {
  return dock.left.includes(id) ? 'left' : 'right'
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function loadState(): UiState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_STATE, dock: loadDock(null) }
    const parsed = JSON.parse(raw) as Partial<UiState>
    return {
      leftWidth: clamp(
        parsed.leftWidth ?? DEFAULT_STATE.leftWidth,
        PANEL_LIMITS.left.min,
        PANEL_LIMITS.left.max
      ),
      rightWidth: clamp(
        parsed.rightWidth ?? DEFAULT_STATE.rightWidth,
        PANEL_LIMITS.right.min,
        PANEL_LIMITS.right.max
      ),
      leftCollapsed: Boolean(parsed.leftCollapsed),
      rightCollapsed: Boolean(parsed.rightCollapsed),
      dock: loadDock(parsed.dock)
    }
  } catch {
    return DEFAULT_STATE
  }
}

const UiContext = createContext<UiContextValue | null>(null)

export function UiProvider({ children }: { children: ReactNode }): JSX.Element {
  const [state, setState] = useState<UiState>(loadState)
  // Focus mode is not persisted between launches (always starts off).
  const [focusMode, setFocusMode] = useState(false)
  const [dialog, setDialog] = useState<DialogKind | null>(null)
  const [palette, setPalette] = useState<PaletteMode | null>(null)
  const [panelDrag, setPanelDrag] = useState<PanelId | null>(null)
  const [searchFocusTick, setSearchFocusTick] = useState(0)
  const [pendingFind, setPendingFind] = useState<PendingFind | null>(null)

  // Persist the layout between launches.
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    } catch {
      /* localStorage unavailable — ignore */
    }
  }, [state])

  const resizeLeft = useCallback((deltaX: number) => {
    setState((s) => ({
      ...s,
      leftWidth: clamp(s.leftWidth + deltaX, PANEL_LIMITS.left.min, PANEL_LIMITS.left.max)
    }))
  }, [])

  const resizeRight = useCallback((deltaX: number) => {
    // Right divider: moving left widens the panel.
    setState((s) => ({
      ...s,
      rightWidth: clamp(s.rightWidth - deltaX, PANEL_LIMITS.right.min, PANEL_LIMITS.right.max)
    }))
  }, [])

  const toggleLeft = useCallback(() => {
    setState((s) => ({ ...s, leftCollapsed: !s.leftCollapsed }))
  }, [])

  const toggleRight = useCallback(() => {
    setState((s) => ({ ...s, rightCollapsed: !s.rightCollapsed }))
  }, [])

  const toggleFocus = useCallback(() => setFocusMode((v) => !v), [])
  const setFocus = useCallback((value: boolean) => setFocusMode(value), [])

  const openDialog = useCallback((kind: DialogKind) => {
    setPalette(null)
    setDialog(kind)
  }, [])
  const closeDialog = useCallback(() => setDialog(null), [])
  const openPalette = useCallback((mode: PaletteMode) => setPalette(mode), [])
  const closePalette = useCallback(() => setPalette(null), [])

  const activatePanel = useCallback((id: PanelId) => {
    setState((s) => {
      const side = sideOf(s.dock, id)
      return {
        ...s,
        ...(side === 'left' ? { leftCollapsed: false } : { rightCollapsed: false }),
        dock: { ...s.dock, active: { ...s.dock.active, [side]: id } }
      }
    })
  }, [])

  const movePanel = useCallback((id: PanelId, side: DockSide, index?: number) => {
    setState((s) => {
      const from = sideOf(s.dock, id)
      const fromList = s.dock[from]
      const at = fromList.indexOf(id)
      const lists = { left: [...s.dock.left], right: [...s.dock.right] }
      lists[from].splice(at, 1)
      // Moving right within the same strip: the removal shifted the target.
      let to = index ?? lists[side].length
      if (from === side && index !== undefined && index > at) to -= 1
      lists[side].splice(Math.max(0, Math.min(to, lists[side].length)), 0, id)
      const active = { ...s.dock.active, [side]: id }
      // The side it left shows its neighbour (or nothing, once empty).
      if (from !== side && s.dock.active[from] === id) {
        active[from] = lists[from][Math.min(at, lists[from].length - 1)] ?? null
      }
      return {
        ...s,
        ...(side === 'left' ? { leftCollapsed: false } : { rightCollapsed: false }),
        dock: { left: lists.left, right: lists.right, active }
      }
    })
  }, [])

  const showSearch = useCallback(() => {
    setFocusMode(false)
    activatePanel('search')
    setSearchFocusTick((n) => n + 1)
  }, [activatePanel])

  const value = useMemo<UiContextValue>(
    () => ({
      ...state,
      focusMode,
      resizeLeft,
      resizeRight,
      toggleLeft,
      toggleRight,
      toggleFocus,
      setFocus,
      dialog,
      openDialog,
      closeDialog,
      palette,
      openPalette,
      closePalette,
      activatePanel,
      movePanel,
      panelDrag,
      setPanelDrag,
      showSearch,
      searchFocusTick,
      pendingFind,
      setPendingFind
    }),
    [
      state,
      focusMode,
      resizeLeft,
      resizeRight,
      toggleLeft,
      toggleRight,
      toggleFocus,
      setFocus,
      dialog,
      openDialog,
      closeDialog,
      palette,
      openPalette,
      closePalette,
      activatePanel,
      movePanel,
      panelDrag,
      showSearch,
      searchFocusTick,
      pendingFind
    ]
  )

  return <UiContext.Provider value={value}>{children}</UiContext.Provider>
}

export function useUi(): UiContextValue {
  const ctx = useContext(UiContext)
  if (!ctx) {
    throw new Error('useUi must be used inside <UiProvider>')
  }
  return ctx
}
