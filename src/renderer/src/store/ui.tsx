import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'

/** Side-panel width limits (px). */
export const PANEL_LIMITS = {
  left: { min: 180, max: 480, default: 280 },
  right: { min: 260, max: 560, default: 360 }
} as const

/** Window layout (panel widths, collapsing) — stored locally in the browser. */
interface UiState {
  leftWidth: number
  rightWidth: number
  leftCollapsed: boolean
  rightCollapsed: boolean
}

/** App-level dialogs (opened from the toolbar, the command palette, shortcuts). */
export type DialogKind = 'settings' | 'backups' | 'export' | 'stats' | 'shortcuts'

/** Command palette mode: actions, or jump to a chapter. */
export type PaletteMode = 'commands' | 'files'

/** Tab of the left panel. */
export type LeftTab = 'project' | 'search'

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
  leftTab: LeftTab
  setLeftTab: (tab: LeftTab) => void
  /** Show the project search (opens the left panel) and focus its field. */
  showSearch: () => void
  /** Bumped by showSearch: the search field focuses itself when it changes. */
  searchFocusTick: number
  pendingFind: PendingFind | null
  setPendingFind: (find: PendingFind | null) => void
}

const STORAGE_KEY = 'book-editor.ui'

const DEFAULT_STATE: UiState = {
  leftWidth: PANEL_LIMITS.left.default,
  rightWidth: PANEL_LIMITS.right.default,
  leftCollapsed: false,
  rightCollapsed: false
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function loadState(): UiState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_STATE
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
      rightCollapsed: Boolean(parsed.rightCollapsed)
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
  const [leftTab, setLeftTab] = useState<LeftTab>('project')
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

  const showSearch = useCallback(() => {
    setFocusMode(false)
    setState((s) => (s.leftCollapsed ? { ...s, leftCollapsed: false } : s))
    setLeftTab('search')
    setSearchFocusTick((n) => n + 1)
  }, [])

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
      leftTab,
      setLeftTab,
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
      leftTab,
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
