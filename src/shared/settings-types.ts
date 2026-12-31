/**
 * Global application settings (stored in app.getPath('userData')/settings.json).
 *
 * Separate from per-project settings (ProjectSettings in project.json):
 * global `defaults` only seed the writing area of NEW projects, after which
 * every project keeps and changes its own settings independently.
 */

import { type ProjectSettings, DEFAULT_PROJECT_SETTINGS } from './project-types'
import { type AiSettings, DEFAULT_AI_SETTINGS } from './ai-types'
import { type ExportMeta, type ExportPreset, type ExportStyle, DEFAULT_EXPORT_META } from './export-types'

export const SETTINGS_SCHEMA_VERSION = 1

export type Theme = 'light' | 'dark'

/** Accent color of the interface (buttons, active items, highlights). */
export type AccentColor = 'amber' | 'purple' | 'blue' | 'green' | 'rose' | 'graphite'

export const ACCENT_COLORS: AccentColor[] = ['amber', 'purple', 'blue', 'green', 'rose', 'graphite']

/** Accent shades per theme: base, hover, and text drawn on an accent fill. */
export const ACCENT_PALETTE: Record<
  AccentColor,
  Record<Theme, { accent: string; hover: string; contrast: string }>
> = {
  amber: {
    light: { accent: '#93652e', hover: '#7f5626', contrast: '#ffffff' },
    dark: { accent: '#d6a05f', hover: '#e3b074', contrast: '#1c1c1c' }
  },
  purple: {
    light: { accent: '#7b4fe8', hover: '#6a3fd6', contrast: '#ffffff' },
    dark: { accent: '#8a5cf5', hover: '#9d78f7', contrast: '#ffffff' }
  },
  blue: {
    light: { accent: '#2f6fdc', hover: '#255fc4', contrast: '#ffffff' },
    dark: { accent: '#4f8ff7', hover: '#6aa1f8', contrast: '#ffffff' }
  },
  green: {
    light: { accent: '#287a4c', hover: '#206840', contrast: '#ffffff' },
    dark: { accent: '#4caf7a', hover: '#5fbe8a', contrast: '#1c1c1c' }
  },
  rose: {
    light: { accent: '#c7405f', hover: '#b13553', contrast: '#ffffff' },
    dark: { accent: '#e0607e', hover: '#e77893', contrast: '#ffffff' }
  },
  graphite: {
    light: { accent: '#555555', hover: '#444444', contrast: '#ffffff' },
    dark: { accent: '#b3b3b3', hover: '#c8c8c8', contrast: '#1c1c1c' }
  }
}

/** Interface language. */
export const UI_LANGUAGES = ['en', 'de', 'es', 'fr', 'it', 'ja', 'pl', 'pt', 'ru', 'uk', 'zh'] as const

export type UiLanguage = (typeof UI_LANGUAGES)[number]

/** Smart-quote style: of the language being written / «guillemets» / „German“ / “English” / as typed. */
export type QuoteStyle = 'auto' | 'guillemets' | 'german' | 'english' | 'off'

export const QUOTE_STYLES: readonly QuoteStyle[] = ['auto', 'guillemets', 'german', 'english', 'off']

/** Smart typography while typing. */
export interface TypographySettings {
  /** Replace straight quotes with typographic ones of the chosen style. */
  quotes: QuoteStyle
  /** "--" → "—" (em dash). */
  dashes: boolean
  /** "..." → "…" (ellipsis). */
  ellipsis: boolean
  /** Capitalize the first letter of a sentence while typing. */
  capitalizeSentences: boolean
}

/** Backup parameters. */
export interface BackupSettings {
  /** Auto-snapshot interval in minutes (0 — off). */
  intervalMinutes: number
  /** Snapshot when a project is opened. */
  onOpen: boolean
  /** Snapshot when a project is closed. */
  onClose: boolean
  /**
   * Snapshot folder. Empty string — inside the project (backups/).
   * Otherwise snapshots go to <customLocation>/<name>-<path hash>.
   */
  customLocation: string
  /** Copies kept in the project also go to the program's own folder. */
  spare: boolean
}

/** Auto-update behavior. */
export interface AutoUpdateSettings {
  /** Silently check for updates on startup and offer to install them. */
  enabled: boolean
}

export interface GlobalSettings {
  schemaVersion: number
  /** The questions of the first start were answered. */
  welcomed: boolean
  theme: Theme
  /** Interface accent color. */
  accent: AccentColor
  /** Interface language (English by default). */
  language: UiLanguage
  /** Default writing-area values for new projects. */
  defaults: ProjectSettings
  /** Debounced text autosave delay, ms. */
  autosaveDelayMs: number
  /** Dictionaries of the spell checker, as Chromium names them; null: chosen by the languages in use. */
  spellLanguages: string[] | null
  /** Smart typography while typing. */
  typography: TypographySettings
  backup: BackupSettings
  /** Author/book metadata applied to every export. */
  exportMeta: ExportMeta
  /** Saved export typography presets. */
  exportPresets: ExportPreset[]
  /** Typography of the last export — prefills the dialog next time. */
  exportStyle: ExportStyle | null
  /** AI provider profiles (no keys; keys live in safeStorage). */
  ai: AiSettings
  autoUpdate: AutoUpdateSettings
}

export const DEFAULT_TYPOGRAPHY_SETTINGS: TypographySettings = {
  quotes: 'auto',
  dashes: true,
  ellipsis: true,
  capitalizeSentences: true
}

export const DEFAULT_BACKUP_SETTINGS: BackupSettings = {
  intervalMinutes: 10,
  onOpen: true,
  onClose: true,
  customLocation: '',
  spare: true
}

export const DEFAULT_AUTO_UPDATE_SETTINGS: AutoUpdateSettings = {
  enabled: true
}

export const DEFAULT_GLOBAL_SETTINGS: GlobalSettings = {
  schemaVersion: SETTINGS_SCHEMA_VERSION,
  welcomed: false,
  theme: 'light',
  accent: 'amber',
  language: 'en',
  defaults: { ...DEFAULT_PROJECT_SETTINGS },
  autosaveDelayMs: 600,
  spellLanguages: null,
  typography: { ...DEFAULT_TYPOGRAPHY_SETTINGS },
  backup: { ...DEFAULT_BACKUP_SETTINGS },
  exportMeta: { ...DEFAULT_EXPORT_META },
  exportPresets: [],
  exportStyle: null,
  ai: { ...DEFAULT_AI_SETTINGS },
  autoUpdate: { ...DEFAULT_AUTO_UPDATE_SETTINGS }
}
