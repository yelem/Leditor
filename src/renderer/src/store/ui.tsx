import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'
import { useSettings } from './settings'
import {
  type DockLayout,
  type DockSide,
  type DockTarget,
  type PanelId,
  activate,
  defaultDock,
  locate,
  movePanel as moveInDock,
  parseDock,
  resizeGroups,
  parsePanelZoom,
  stepPanelZoom,
  withAssistant
} from './dock-layout'

export type { DockGroup, DockLayout, DockSide, DockTarget, PanelId } from './dock-layout'

/**
 * Side-panel width limits (px). Both sides share the range: any panel can be
 * docked on either side, and the assistant needs the room on the left too.
 */
export const PANEL_LIMITS = {
  left: { min: 180, max: 560, default: 280 },
  right: { min: 180, max: 560, default: 360 }
} as const

/** Window layout (panel widths, collapsing, docking) — stored locally. */
interface UiState {
  leftWidth: number
  rightWidth: number
  leftCollapsed: boolean
  rightCollapsed: boolean
  dock: DockLayout
  /** Size of the panels' contents, where it is not 1. */
  panelZoom: Partial<Record<PanelId, number>>
}

/** App-level dialogs (opened from the toolbar, the command palette, shortcuts). */
/** `settings-ai`: the settings, open at the assistant. */
export type DialogKind = 'settings' | 'settings-ai' | 'backups' | 'export' | 'stats' | 'shortcuts' | 'import' | 'versions' | 'recover'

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
  /** Without a query: open the bar for replacing. */
  replace?: boolean
}

export interface AllSearch {
  query: string
  caseSensitive: boolean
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
  /** The chapter of the dialog with earlier versions. */
  versionsOf: string | null
  openVersions: (docId: string) => void
  closeDialog: () => void
  /** Open the import dialog, with files already dropped on the window if any. */
  openImport: (files?: File[]) => void
  importFiles: File[]
  palette: PaletteMode | null
  openPalette: (mode: PaletteMode) => void
  closePalette: () => void
  /** Show a panel: select its tab and open its side if it is collapsed. */
  activatePanel: (id: PanelId) => void
  /** Move a panel among a group's tabs, or above or below a group, and show it. */
  movePanel: (id: PanelId, target: DockTarget) => void
  /** Divide the height of two stacked groups: `share` (0–1) goes to the upper. */
  resizeStack: (side: DockSide, upperId: string, share: number) => void
  /** Change the size of a panel's contents by steps of 10%; null puts it back. */
  zoomPanel: (id: PanelId, steps: number | null) => void
  /** The panel tab being dragged (edge drop zones show while it is set). */
  panelDrag: PanelId | null
  setPanelDrag: (id: PanelId | null) => void
  /** Show the project search (opens its side) and focus its field. */
  showSearch: () => void
  /** Bumped by showSearch: the search field focuses itself when it changes. */
  searchFocusTick: number
  /** Open the search of the whole project with this query. */
  searchAll: (search: AllSearch) => void
  /** Taken by the project search. */
  pendingSearch: AllSearch | null
  clearPendingSearch: () => void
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
  dock: defaultDock(),
  panelZoom: {}
}

/** The stored layout, or the default one. */
function loadDock(raw: unknown): DockLayout {
  const stored = parseDock(raw)
  if (stored) return stored
  const legacyNotes = localStorage.getItem(LEGACY_RIGHT_TAB_KEY) === 'notes'
  return legacyNotes ? activate(defaultDock(), 'notes') : defaultDock()
}

/** The side a panel is put on, or shown on, is opened if it was collapsed. */
const opened = (side: DockSide): Partial<UiState> =>
  side === 'left' ? { leftCollapsed: false } : { rightCollapsed: false }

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
      dock: loadDock(parsed.dock),
      panelZoom: parsePanelZoom(parsed.panelZoom)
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

  // The assistant's panel comes and goes with its switch in the settings.
  const { settings, loaded } = useSettings()
  const assistant = settings.ai.enabled
  useEffect(() => {
    if (loaded) setState((s) => ({ ...s, dock: withAssistant(s.dock, assistant) }))
  }, [loaded, assistant])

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
  const [versionsOf, setVersionsOf] = useState<string | null>(null)
  const openVersions = useCallback((docId: string) => {
    setPalette(null)
    setVersionsOf(docId)
    setDialog('versions')
  }, [])
  const [importFiles, setImportFiles] = useState<File[]>([])
  const openImport = useCallback((files: File[] = []) => {
    setPalette(null)
    setImportFiles(files)
    setDialog('import')
  }, [])
  const openPalette = useCallback((mode: PaletteMode) => setPalette(mode), [])
  const closePalette = useCallback(() => setPalette(null), [])

  const activatePanel = useCallback((id: PanelId) => {
    setState((s) => ({ ...s, ...opened(locate(s.dock, id).side), dock: activate(s.dock, id) }))
  }, [])

  const movePanel = useCallback((id: PanelId, target: DockTarget) => {
    setState((s) => ({ ...s, ...opened(target.side), dock: moveInDock(s.dock, id, target) }))
  }, [])

  const resizeStack = useCallback((side: DockSide, upperId: string, share: number) => {
    setState((s) => ({ ...s, dock: resizeGroups(s.dock, side, upperId, share) }))
  }, [])

  const zoomPanel = useCallback((id: PanelId, steps: number | null) => {
    setState((s) => {
      const panelZoom = stepPanelZoom(s.panelZoom, id, steps)
      return panelZoom === s.panelZoom ? s : { ...s, panelZoom }
    })
  }, [])

  const showSearch = useCallback(() => {
    setFocusMode(false)
    activatePanel('search')
    setSearchFocusTick((n) => n + 1)
  }, [activatePanel])
  const [pendingSearch, setPendingSearch] = useState<AllSearch | null>(null)
  const searchAll = useCallback(
    (search: AllSearch) => {
      setPendingSearch(search)
      showSearch()
    },
    [showSearch]
  )
  const clearPendingSearch = useCallback(() => setPendingSearch(null), [])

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
      versionsOf,
      openVersions,
      closeDialog,
      openImport,
      importFiles,
      palette,
      openPalette,
      closePalette,
      activatePanel,
      movePanel,
      resizeStack,
      zoomPanel,
      panelDrag,
      setPanelDrag,
      showSearch,
      searchFocusTick,
      searchAll,
      pendingSearch,
      clearPendingSearch,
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
      versionsOf,
      openVersions,
      closeDialog,
      openImport,
      importFiles,
      palette,
      openPalette,
      closePalette,
      activatePanel,
      movePanel,
      resizeStack,
      zoomPanel,
      panelDrag,
      showSearch,
      searchFocusTick,
      searchAll,
      pendingSearch,
      clearPendingSearch,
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
