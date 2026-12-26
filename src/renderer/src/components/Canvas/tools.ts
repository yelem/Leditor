import { useCallback, useState } from 'react'
import type {
  Brush,
  CanvasColor,
  LinkArrows,
  LinkCurve,
  ShapeKind,
  TextLook
} from '@shared/canvas-types'

export type Tool = 'select' | 'hand' | Brush | 'eraser' | 'text' | 'note' | 'shape' | 'link' | 'frame'

export interface BrushLook {
  color: CanvasColor
  size: number
  opacity: number
  smooth: number
}

/** What each tool draws with, and how the canvas behaves. Kept per computer. */
export interface ToolSettings {
  pen: BrushLook
  pencil: BrushLook
  marker: BrushLook
  eraser: { size: number; whole: boolean }
  shape: {
    shape: ShapeKind
    stroke: CanvasColor
    fill: CanvasColor | null
    size: number
    dash: boolean
  }
  text: TextLook
  note: { fill: CanvasColor }
  link: { color: CanvasColor; size: number; dash: boolean; arrows: LinkArrows; curve: LinkCurve }
  prefs: {
    /** Dots on the background. */
    grid: boolean
    /** Things moved stop at the dots. */
    snapGrid: boolean
    /** Things moved line up with others. */
    guides: boolean
    minimap: boolean
    /** The wheel zooms (it scrolls otherwise). */
    wheelZoom: boolean
    /** The pressure of a pen changes the width of its line. */
    pressure: boolean
  }
}

export const DEFAULT_TOOLS: ToolSettings = {
  pen: { color: 'ink', size: 5, opacity: 1, smooth: 0.5 },
  pencil: { color: 'gray', size: 3, opacity: 0.8, smooth: 0.3 },
  marker: { color: 'yellow', size: 22, opacity: 0.45, smooth: 0.5 },
  eraser: { size: 24, whole: false },
  shape: { shape: 'rect', stroke: 'ink', fill: null, size: 2, dash: false },
  text: { fontFamily: 'system-ui, -apple-system, sans-serif', fontSize: 18, color: 'ink', align: 'left' },
  note: { fill: 'yellow' },
  link: { color: 'gray', size: 2, dash: false, arrows: 'end', curve: 'curve' },
  prefs: { grid: true, snapGrid: false, guides: true, minimap: true, wheelZoom: false, pressure: true }
}

const KEY = 'book-editor.canvasTools'

function loadTools(): ToolSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    // Group by group, value by value: only what is of the expected type.
    const out = structuredClone(DEFAULT_TOOLS) as unknown as Record<string, Record<string, unknown>>
    for (const [group, defaults] of Object.entries(out)) {
      const stored = raw?.[group]
      if (!stored || typeof stored !== 'object') continue
      for (const key of Object.keys(defaults)) {
        const value = (stored as Record<string, unknown>)[key]
        if (typeof value === typeof defaults[key] || (group === 'shape' && key === 'fill' && typeof value === 'string')) {
          defaults[key] = value
        }
      }
    }
    return out as unknown as ToolSettings
  } catch {
    return DEFAULT_TOOLS
  }
}

export type ChangeTools = <K extends keyof ToolSettings>(group: K, patch: Partial<ToolSettings[K]>) => void

export function useToolSettings(): [ToolSettings, ChangeTools] {
  const [tools, setTools] = useState(loadTools)
  const change = useCallback<ChangeTools>((group, patch) => {
    setTools((prev) => {
      const next = { ...prev, [group]: { ...prev[group], ...patch } }
      try {
        localStorage.setItem(KEY, JSON.stringify(next))
      } catch {
        /* storage unavailable — the choice still works for this session */
      }
      return next
    })
  }, [])
  return [tools, change]
}

/** Shortcut keys of the tools (KeyboardEvent.code, without modifiers). */
export const TOOL_KEYS: Record<string, Tool> = {
  KeyV: 'select',
  KeyH: 'hand',
  KeyP: 'pen',
  KeyB: 'pencil',
  KeyM: 'marker',
  KeyE: 'eraser',
  KeyT: 'text',
  KeyN: 'note',
  KeyR: 'shape',
  KeyL: 'link',
  KeyF: 'frame'
}

export const toolKey = (tool: Tool): string =>
  Object.entries(TOOL_KEYS).find(([, t]) => t === tool)?.[0].replace('Key', '') ?? ''

export const isBrush = (tool: Tool): tool is Brush =>
  tool === 'pen' || tool === 'pencil' || tool === 'marker'
