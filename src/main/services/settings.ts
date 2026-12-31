/**
 * Global application settings service.
 * Reads/writes app.getPath('userData')/settings.json (atomically).
 */

import { app } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import {
  type AutoUpdateSettings,
  type BackupSettings,
  type QuoteStyle,
  QUOTE_STYLES,
  type GlobalSettings,
  type TypographySettings,
  DEFAULT_AUTO_UPDATE_SETTINGS,
  DEFAULT_GLOBAL_SETTINGS,
  DEFAULT_TYPOGRAPHY_SETTINGS,
  SETTINGS_SCHEMA_VERSION
} from '@shared/settings-types'
import { formerSpellLanguages } from './spell-languages'
import { type ProjectSettings, DEFAULT_PROJECT_SETTINGS } from '@shared/project-types'
import {
  type AiProfile,
  type AiSettings,
  AI_EFFORTS,
  AI_PROVIDER_KINDS,
  DEFAULT_AI_SETTINGS
} from '@shared/ai-types'
import {
  type ExportMeta,
  type ExportPreset,
  type ExportStyle,
  DEFAULT_EXPORT_STYLE
} from '@shared/export-types'
import { type AccentColor, type UiLanguage, ACCENT_COLORS, UI_LANGUAGES } from '@shared/settings-types'
import { atomicWriteJson } from './storage'
import { withLock } from './lock'
import { setMainLanguage } from '../i18n'

let assistantOn = DEFAULT_AI_SETTINGS.enabled
/** Whether the assistant is on, as of the last read or write of the settings. */
export const isAssistantOn = (): boolean => assistantOn

/**
 * Settings and AI-key writes run one at a time, in the order they arrive.
 * Two quick saves could otherwise land on disk in reverse, and a save that
 * forgets a key (see ipc/settings) must not overtake the key set right after
 * it. The key is not a path, so it cannot collide with the project locks.
 */
export function withSettingsLock<T>(fn: () => Promise<T>): Promise<T> {
  return withLock('\u0000settings', fn)
}

function settingsFilePath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}
function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}
function str(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.length > 0 ? value : fallback
}

/** Normalize the set of AI profiles (no keys). */
export function normalizeAi(raw: Partial<AiSettings> | undefined): AiSettings {
  const profilesIn = Array.isArray(raw?.profiles) ? raw.profiles : []
  const profiles: AiProfile[] = profilesIn
    .filter((p): p is AiProfile => typeof p?.id === 'string')
    .map((p) => ({
      id: p.id,
      name: str(p.name, 'Profile'),
      // Known kinds are kept as they are; anything else (a file from a newer
      // version, a hand edit) falls back to the OpenAI-compatible kind, as
      // before chatgpt-plan existed.
      kind: AI_PROVIDER_KINDS.includes(p.kind) ? p.kind : 'openai',
      baseUrl: typeof p.baseUrl === 'string' ? p.baseUrl : '',
      model: typeof p.model === 'string' ? p.model : ''
    }))
  const activeId = typeof raw?.activeProfileId === 'string' ? raw.activeProfileId : null
  const active = activeId && profiles.some((p) => p.id === activeId) ? activeId : null
  const effort = AI_EFFORTS.includes(raw?.effort as AiSettings['effort'])
    ? (raw?.effort as AiSettings['effort'])
    : DEFAULT_AI_SETTINGS.effort
  return { enabled: bool(raw?.enabled, DEFAULT_AI_SETTINGS.enabled), activeProfileId: active, profiles, effort }
}

/** Normalize typography settings. */
function normalizeTypography(raw: Partial<TypographySettings> | undefined): TypographySettings {
  const d = DEFAULT_TYPOGRAPHY_SETTINGS
  return {
    quotes: QUOTE_STYLES.includes(raw?.quotes as QuoteStyle) ? (raw?.quotes as QuoteStyle) : d.quotes,
    dashes: bool(raw?.dashes, d.dashes),
    ellipsis: bool(raw?.ellipsis, d.ellipsis),
    capitalizeSentences: bool(raw?.capitalizeSentences, d.capitalizeSentences)
  }
}

/** Normalize export metadata (all fields optional — empty is a valid value). */
function normalizeExportMeta(raw: Partial<ExportMeta> | undefined, language: UiLanguage): ExportMeta {
  const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
  return {
    authorFirstName: text(raw?.authorFirstName),
    authorLastName: text(raw?.authorLastName),
    homePage: text(raw?.homePage),
    language: str(raw?.language, language)
  }
}

/** Page margin in cm, clamped to something a printer can actually do. */
function margin(value: unknown, fallback: number): number {
  return Math.min(10, Math.max(0, num(value, fallback)))
}

/** Normalize export typography; null when nothing usable was stored. */
export function normalizeExportStyle(raw: Partial<ExportStyle> | undefined | null): ExportStyle | null {
  if (!raw || typeof raw !== 'object') return null
  const d = DEFAULT_EXPORT_STYLE
  const mode = raw.chapterTitle
  return {
    fontFamily: str(raw.fontFamily, d.fontFamily),
    fontSizePt: Math.min(72, Math.max(6, num(raw.fontSizePt, d.fontSizePt))),
    lineHeight: Math.min(4, Math.max(1, num(raw.lineHeight, d.lineHeight))),
    spaceBeforePt: Math.min(72, Math.max(0, num(raw.spaceBeforePt, d.spaceBeforePt))),
    spaceAfterPt: Math.min(72, Math.max(0, num(raw.spaceAfterPt, d.spaceAfterPt))),
    firstLineIndent: bool(raw.firstLineIndent, d.firstLineIndent),
    justify: bool(raw.justify, d.justify),
    hyphenation: bool(raw.hyphenation, d.hyphenation),
    pageSize: raw.pageSize === 'a5' || raw.pageSize === 'letter' ? raw.pageSize : d.pageSize,
    margins: {
      top: margin(raw.margins?.top, d.margins.top),
      bottom: margin(raw.margins?.bottom, d.margins.bottom),
      left: margin(raw.margins?.left, d.margins.left),
      right: margin(raw.margins?.right, d.margins.right)
    },
    chapterTitle: mode === 'centered' || mode === 'none' ? mode : 'heading',
    partTitles: bool(raw.partTitles, d.partTitles)
  }
}

/** Normalize saved export presets, dropping malformed entries. */
function normalizeExportPresets(raw: unknown): ExportPreset[] {
  if (!Array.isArray(raw)) return []
  const out: ExportPreset[] = []
  for (const item of raw as Array<Partial<ExportPreset>>) {
    const style = normalizeExportStyle(item?.style)
    if (typeof item?.id !== 'string' || !style) continue
    out.push({ id: item.id, name: str(item.name, 'Preset'), style })
  }
  return out
}

/** Normalize auto-update settings. */
function normalizeAutoUpdate(raw: Partial<AutoUpdateSettings> | undefined): AutoUpdateSettings {
  return { enabled: bool(raw?.enabled, DEFAULT_AUTO_UPDATE_SETTINGS.enabled) }
}

/** Merge an arbitrary object with defaults, dropping invalid/extra fields. */
function normalize(raw: Partial<GlobalSettings> | undefined): GlobalSettings {
  const d = DEFAULT_GLOBAL_SETTINGS
  const inDefaults = (raw?.defaults ?? {}) as Partial<ProjectSettings>
  const inBackup = (raw?.backup ?? {}) as Partial<BackupSettings>
  const language: UiLanguage = UI_LANGUAGES.includes(raw?.language as UiLanguage)
    ? (raw?.language as UiLanguage)
    : 'en'
  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    // Settings written before the question existed belong to someone settled in.
    welcomed: bool(raw?.welcomed, true),
    theme: raw?.theme === 'dark' ? 'dark' : 'light',
    accent: ACCENT_COLORS.includes(raw?.accent as AccentColor) ? (raw?.accent as AccentColor) : d.accent,
    language,
    defaults: {
      fontFamily: str(inDefaults.fontFamily, DEFAULT_PROJECT_SETTINGS.fontFamily),
      fontSize: num(inDefaults.fontSize, DEFAULT_PROJECT_SETTINGS.fontSize),
      lineHeight: num(inDefaults.lineHeight, DEFAULT_PROJECT_SETTINGS.lineHeight),
      editorWidth: num(inDefaults.editorWidth, DEFAULT_PROJECT_SETTINGS.editorWidth),
      typewriterMode: bool(inDefaults.typewriterMode, DEFAULT_PROJECT_SETTINGS.typewriterMode),
      pageBreaks: bool(inDefaults.pageBreaks, DEFAULT_PROJECT_SETTINGS.pageBreaks),
      firstLineIndent: bool(inDefaults.firstLineIndent, DEFAULT_PROJECT_SETTINGS.firstLineIndent),
      paragraphSpacing: bool(inDefaults.paragraphSpacing, DEFAULT_PROJECT_SETTINGS.paragraphSpacing),
      notesFontSize: num(inDefaults.notesFontSize, DEFAULT_PROJECT_SETTINGS.notesFontSize)
    },
    spellLanguages: Array.isArray(raw?.spellLanguages)
      ? raw.spellLanguages.filter((l) => typeof l === 'string' && /^[a-zA-Z-]{2,12}$/.test(l)).slice(0, 20)
      : raw && raw.spellLanguages === undefined
        ? formerSpellLanguages(language)
        : null,
    autosaveDelayMs: Math.max(100, num(raw?.autosaveDelayMs, d.autosaveDelayMs)),
    typography: normalizeTypography(raw?.typography),
    backup: {
      intervalMinutes: Math.max(0, num(inBackup.intervalMinutes, d.backup.intervalMinutes)),
      onOpen: bool(inBackup.onOpen, d.backup.onOpen),
      onClose: bool(inBackup.onClose, d.backup.onClose),
      customLocation:
        typeof inBackup.customLocation === 'string' ? inBackup.customLocation : '',
      spare: bool(inBackup.spare, d.backup.spare)
    },
    exportMeta: normalizeExportMeta(raw?.exportMeta, language),
    exportPresets: normalizeExportPresets(raw?.exportPresets),
    exportStyle: normalizeExportStyle(raw?.exportStyle),
    ai: normalizeAi(raw?.ai),
    autoUpdate: normalizeAutoUpdate(raw?.autoUpdate)
  }
}

/** Read global settings (or defaults if the file is missing/corrupted). */
export async function getSettings(): Promise<GlobalSettings> {
  try {
    const raw = await fs.readFile(settingsFilePath(), 'utf8')
    const settings = normalize(JSON.parse(raw) as Partial<GlobalSettings>)
    setMainLanguage(settings.language)
    assistantOn = settings.ai.enabled
    return settings
  } catch (error) {
    // The next change writes the file anew: what was in it is kept beside.
    if (error instanceof SyntaxError) {
      await fs.copyFile(settingsFilePath(), join(app.getPath('userData'), 'settings.damaged.json')).catch(() => undefined)
    }
    setMainLanguage(DEFAULT_GLOBAL_SETTINGS.language)
    return { ...DEFAULT_GLOBAL_SETTINGS }
  }
}

/** Save global settings (normalizing the input). Returns what was applied. */
export async function saveSettings(settings: GlobalSettings): Promise<GlobalSettings> {
  const normalized = normalize(settings)
  await atomicWriteJson(settingsFilePath(), normalized)
  setMainLanguage(normalized.language)
  assistantOn = normalized.ai.enabled
  return normalized
}
