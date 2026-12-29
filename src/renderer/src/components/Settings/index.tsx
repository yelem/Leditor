import { useEffect, useState } from 'react'
import { useProject, useSettings } from '@renderer/store'
import type { TranslationKey } from '@shared/i18n'
import { ACCENT_COLORS, ACCENT_PALETTE } from '@shared/settings-types'
import { useT } from '@renderer/lib/i18n'
import { NumberField, FONT_PX_PRESETS, LINE_HEIGHT_PRESETS } from '@renderer/components/common/NumberField'
import { FontSelect } from '@renderer/components/common/FontSelect'
import { LanguageSelect } from '@renderer/components/common/LanguageSelect'
import { AiSettingsSection } from './AiSettings'
import { SpellSettingsSection } from './SpellSettings'
import { UpdateSettingsSection } from './UpdateSettings'
import './settings.css'
import { Icon } from '@renderer/components/common/Icon'
import { useFrameDim } from '@renderer/lib/frame-dim'

type TabId = 'appearance' | 'typography' | 'export' | 'saving' | 'ai' | 'spell' | 'update'

/**
 * `desktop`: makes no sense in a web page. Elements marked with data-desktop are
 * hidden by the browser demo (site/demo) and mean nothing in the program.
 */
const TABS: Array<{ id: TabId; labelKey: TranslationKey; desktop?: boolean }> = [
  { id: 'appearance', labelKey: 'settings.tabAppearance' },
  { id: 'typography', labelKey: 'settings.tabTypography' },
  { id: 'export', labelKey: 'settings.tabExport' },
  { id: 'saving', labelKey: 'settings.tabSaving' },
  { id: 'ai', labelKey: 'settings.tabAi' },
  { id: 'spell', labelKey: 'settings.tabSpell', desktop: true },
  { id: 'update', labelKey: 'settings.tabUpdate', desktop: true }
]

/** Global application settings screen (stored in userData). */
export function SettingsDialog({
  startAt = 'appearance',
  onClose
}: {
  startAt?: TabId
  onClose: () => void
}): JSX.Element {
  // The OS-drawn window frame cannot be covered by the backdrop: darken it too.
  useFrameDim(true)
  const t = useT()
  const { settings, patch, adopt } = useSettings()
  const { manifest, updateSettings } = useProject()
  const { defaults, backup, typography, exportMeta } = settings
  const [tab, setTab] = useState<TabId>(startAt)
  // Short "applied" confirmation after copying the defaults into the project.
  const [applied, setApplied] = useState(false)

  useEffect(() => {
    if (!applied) return
    const timer = setTimeout(() => setApplied(false), 2000)
    return () => clearTimeout(timer)
  }, [applied])

  // The open project keeps its own writing-area settings; this copies the
  // defaults into it, so changing them here has a visible effect right away.
  const applyDefaultsToProject = (): void => {
    void updateSettings({
      fontFamily: defaults.fontFamily,
      fontSize: defaults.fontSize,
      lineHeight: defaults.lineHeight,
      editorWidth: defaults.editorWidth
    })
    setApplied(true)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="settings__backdrop" onMouseDown={onClose}>
      <div
        className="settings"
        role="dialog"
        aria-modal="true"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="settings__header">
          <h2 className="settings__title">{t('settings.title')}</h2>
          <button type="button" className="settings__close" onClick={onClose} aria-label={t('common.close')}>
            <Icon name="x" />
          </button>
        </header>

        <div className="settings__main">
          <nav className="settings__nav">
            {TABS.filter(({ id }) => id !== 'ai' || settings.ai.enabled).map((tabDef) => (
              <button
                key={tabDef.id}
                type="button"
                data-desktop={tabDef.desktop}
                className={tab === tabDef.id ? 'settings__nav-item is-active' : 'settings__nav-item'}
                onClick={() => setTab(tabDef.id)}
              >
                {t(tabDef.labelKey)}
              </button>
            ))}
          </nav>

          <div className="settings__body">
            {tab === 'appearance' && (
              <>
                <section className="settings__section">
                  <h3 className="settings__heading">{t('settings.language')}</h3>
                  <LanguageSelect value={settings.language} onChange={(language) => patch({ language })} />
                </section>

                <section className="settings__section">
                  <h3 className="settings__heading">{t('settings.theme')}</h3>
                  <div className="settings__segmented">
                    <button
                      type="button"
                      className={settings.theme === 'light' ? 'is-active' : ''}
                      onClick={() => patch({ theme: 'light' })}
                    >
                      <IconSun />
                      {t('settings.light')}
                    </button>
                    <button
                      type="button"
                      className={settings.theme === 'dark' ? 'is-active' : ''}
                      onClick={() => patch({ theme: 'dark' })}
                    >
                      <IconMoon />
                      {t('settings.dark')}
                    </button>
                  </div>
                </section>

                <section className="settings__section">
                  <h3 className="settings__heading">{t('settings.accent')}</h3>
                  <div className="settings__swatches" role="radiogroup" aria-label={t('settings.accent')}>
                    {ACCENT_COLORS.map((id) => (
                      <button
                        key={id}
                        type="button"
                        role="radio"
                        aria-checked={settings.accent === id}
                        className={`settings__swatch${settings.accent === id ? ' is-active' : ''}`}
                        style={{ background: ACCENT_PALETTE[id][settings.theme].accent }}
                        title={t(`accent.${id}`)}
                        aria-label={t(`accent.${id}`)}
                        onClick={() => patch({ accent: id })}
                      />
                    ))}
                  </div>
                </section>

                <section className="settings__section" data-desktop>
                  <h3 className="settings__heading">{t('settings.tabAi')}</h3>
                  <p className="settings__note">{t('settings.assistantNote')}</p>
                  <label className="settings__field settings__field--switch">
                    <span>{t('settings.assistant')}</span>
                    <input
                      type="checkbox"
                      role="switch"
                      className="switch"
                      checked={settings.ai.enabled}
                      onChange={(e) => patch({ ai: { ...settings.ai, enabled: e.target.checked } })}
                    />
                  </label>
                </section>

                <section className="settings__section">
                  <h3 className="settings__heading">{t('settings.defaultsHeading')}</h3>
                  <p className="settings__note">{t('settings.defaultsNote')}</p>

                  <div className="settings__field settings__field--stack">
                    <span className="settings__label">{t('settings.font')}</span>
                    <FontSelect
                      className="settings__select"
                      value={defaults.fontFamily}
                      onChange={(v) => patch({ defaults: { ...defaults, fontFamily: v } })}
                    />
                  </div>

                  <div className="settings__field">
                    <span className="settings__label">{t('settings.fontSize')}</span>
                    <NumberField
                      presets={FONT_PX_PRESETS}
                      value={defaults.fontSize}
                      min={8}
                      max={120}
                      suffix="px"
                      onCommit={(v) => patch({ defaults: { ...defaults, fontSize: v } })}
                    />
                  </div>

                  <div className="settings__field">
                    <span className="settings__label">{t('settings.lineHeight')}</span>
                    <NumberField
                      presets={LINE_HEIGHT_PRESETS}
                      value={defaults.lineHeight}
                      min={1}
                      max={4}
                      step={0.1}
                      onCommit={(v) => patch({ defaults: { ...defaults, lineHeight: v } })}
                    />
                  </div>

                  <div className="settings__field">
                    <span className="settings__label">{t('settings.width')}</span>
                    <NumberField
                      value={defaults.editorWidth}
                      min={300}
                      max={2000}
                      step={10}
                      suffix="px"
                      onCommit={(v) => patch({ defaults: { ...defaults, editorWidth: v } })}
                    />
                  </div>

                  <div className="settings__path-actions">
                    <button
                      type="button"
                      className="settings__minor-btn"
                      disabled={!manifest}
                      onClick={applyDefaultsToProject}
                    >
                      {t('settings.applyToCurrent')}
                    </button>
                    {applied && <span className="settings__saved">{t('settings.applied')}</span>}
                  </div>
                </section>
              </>
            )}

            {tab === 'typography' && (
              <section className="settings__section">
                <h3 className="settings__heading">{t('settings.smartTypography')}</h3>
                <p className="settings__note">{t('settings.smartTypographyNote')}</p>

                <div className="settings__field settings__field--stack">
                  <span className="settings__label">{t('settings.quotes')}</span>
                  <div className="settings__segmented">
                    <button
                      type="button"
                      className={typography.quotes === 'guillemets' ? 'is-active' : ''}
                      onClick={() => patch({ typography: { ...typography, quotes: 'guillemets' } })}
                    >
                      {t('settings.quotesGuillemets')}
                    </button>
                    <button
                      type="button"
                      className={typography.quotes === 'german' ? 'is-active' : ''}
                      onClick={() => patch({ typography: { ...typography, quotes: 'german' } })}
                    >
                      {t('settings.quotesGerman')}
                    </button>
                    <button
                      type="button"
                      className={typography.quotes === 'off' ? 'is-active' : ''}
                      onClick={() => patch({ typography: { ...typography, quotes: 'off' } })}
                    >
                      {t('settings.quotesStraight')}
                    </button>
                  </div>
                </div>

                <label className="settings__field settings__field--switch">
                  <span>{t('settings.dashes')}</span>
                  <input
                    type="checkbox"
                    role="switch"
                    className="switch"
                    checked={typography.dashes}
                    onChange={(e) =>
                      patch({ typography: { ...typography, dashes: e.target.checked } })
                    }
                  />
                </label>

                <label className="settings__field settings__field--switch">
                  <span>{t('settings.ellipsis')}</span>
                  <input
                    type="checkbox"
                    role="switch"
                    className="switch"
                    checked={typography.ellipsis}
                    onChange={(e) =>
                      patch({ typography: { ...typography, ellipsis: e.target.checked } })
                    }
                  />
                </label>

                <label className="settings__field settings__field--switch">
                  <span>{t('settings.capitalizeSentences')}</span>
                  <input
                    type="checkbox"
                    role="switch"
                    className="switch"
                    checked={typography.capitalizeSentences}
                    onChange={(e) =>
                      patch({
                        typography: { ...typography, capitalizeSentences: e.target.checked }
                      })
                    }
                  />
                </label>
              </section>
            )}

            {tab === 'export' && (
              <section className="settings__section">
                <h3 className="settings__heading">{t('settings.exportMetaHeading')}</h3>
                <p className="settings__note">{t('settings.exportMetaNote')}</p>

                <div className="settings__field settings__field--stack">
                  <span className="settings__label">{t('settings.authorFirstName')}</span>
                  <input
                    className="settings__select"
                    value={exportMeta.authorFirstName}
                    onChange={(e) =>
                      patch({ exportMeta: { ...exportMeta, authorFirstName: e.target.value } })
                    }
                  />
                </div>

                <div className="settings__field settings__field--stack">
                  <span className="settings__label">{t('settings.authorLastName')}</span>
                  <input
                    className="settings__select"
                    value={exportMeta.authorLastName}
                    onChange={(e) =>
                      patch({ exportMeta: { ...exportMeta, authorLastName: e.target.value } })
                    }
                  />
                </div>

                <div className="settings__field settings__field--stack">
                  <span className="settings__label">{t('settings.authorHomePage')}</span>
                  <input
                    className="settings__select"
                    placeholder="https://…"
                    value={exportMeta.homePage}
                    onChange={(e) =>
                      patch({ exportMeta: { ...exportMeta, homePage: e.target.value } })
                    }
                  />
                </div>

                <div className="settings__field settings__field--stack">
                  <span className="settings__label">
                    {t('settings.bookLanguage')}
                    <span className="settings__hint">{t('settings.bookLanguageHint')}</span>
                  </span>
                  <input
                    className="settings__select"
                    value={exportMeta.language}
                    onChange={(e) =>
                      patch({ exportMeta: { ...exportMeta, language: e.target.value } })
                    }
                  />
                </div>
              </section>
            )}

            {tab === 'saving' && (
              <>
                <section className="settings__section">
                  <h3 className="settings__heading">{t('settings.autosave')}</h3>
                  <div className="settings__field">
                    <span className="settings__label">{t('settings.autosaveDelay')}</span>
                    <NumberField
                      value={settings.autosaveDelayMs / 1000}
                      min={0.2}
                      max={60}
                      step={0.5}
                      suffix={t('settings.sec')}
                      onCommit={(v) => patch({ autosaveDelayMs: Math.round(v * 1000) })}
                    />
                  </div>
                </section>

                <section className="settings__section">
                  <h3 className="settings__heading">{t('settings.backup')}</h3>
                  <p className="settings__note">{t('settings.backupNote')}</p>

                  <div className="settings__field settings__field--stack">
                    <span className="settings__label">{t('settings.backupFolder')}</span>
                    <div className="settings__path">
                      <span
                        className="settings__path-value"
                        title={backup.customLocation || undefined}
                      >
                        {backup.customLocation || t('settings.backupDefaultLocation')}
                      </span>
                    </div>
                    <div className="settings__path-actions">
                      <button
                        type="button"
                        className="settings__minor-btn"
                        onClick={() => {
                          void window.api.backup.pickLocation().then(adopt).catch(() => undefined)
                        }}
                      >
                        {t('settings.chooseFolder')}
                      </button>
                      <button
                        type="button"
                        className="settings__minor-btn"
                        disabled={!backup.customLocation}
                        onClick={() => {
                          void window.api.backup.resetLocation().then(adopt).catch(() => undefined)
                        }}
                      >
                        {t('settings.byDefault')}
                      </button>
                    </div>
                  </div>

                  <div className="settings__field">
                    <span className="settings__label">
                      {t('settings.snapshotInterval')}
                      <span className="settings__hint">{t('settings.zeroOff')}</span>
                    </span>
                    <NumberField
                      value={backup.intervalMinutes}
                      min={0}
                      max={1440}
                      suffix={t('settings.min')}
                      onCommit={(v) => patch({ backup: { ...backup, intervalMinutes: v } })}
                    />
                  </div>

                  <label className="settings__field settings__field--switch">
                    <span>{t('settings.snapshotOnOpen')}</span>
                    <input
                      type="checkbox"
                      role="switch"
                      className="switch"
                      checked={backup.onOpen}
                      onChange={(e) => patch({ backup: { ...backup, onOpen: e.target.checked } })}
                    />
                  </label>

                  <label className="settings__field settings__field--switch">
                    <span>{t('settings.snapshotOnClose')}</span>
                    <input
                      type="checkbox"
                      role="switch"
                      className="switch"
                      checked={backup.onClose}
                      onChange={(e) => patch({ backup: { ...backup, onClose: e.target.checked } })}
                    />
                  </label>

                  {!backup.customLocation && (
                    <label className="settings__field settings__field--switch">
                      <span className="settings__label">
                        {t('settings.spareCopies')}
                        <span className="settings__hint">{t('settings.spareHint')}</span>
                      </span>
                      <input
                        type="checkbox"
                        role="switch"
                        className="switch"
                        checked={backup.spare}
                        onChange={(e) => patch({ backup: { ...backup, spare: e.target.checked } })}
                      />
                    </label>
                  )}

                  <p className="settings__note">{t('settings.keepNote')}</p>
                </section>
              </>
            )}

            {tab === 'ai' && <AiSettingsSection />}
            {tab === 'spell' && <SpellSettingsSection />}
            {tab === 'update' && <UpdateSettingsSection />}
          </div>
        </div>

        <footer className="settings__footer">
          <span className="settings__saved">{t('settings.autoSaved')}</span>
          <button type="button" className="settings__done" onClick={onClose}>
            {t('settings.done')}
          </button>
        </footer>
      </div>
    </div>
  )
}

const themeIconProps = {
  width: 15,
  height: 15,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true
}

function IconSun(): JSX.Element {
  return (
    <svg {...themeIconProps}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  )
}

function IconMoon(): JSX.Element {
  return (
    <svg {...themeIconProps}>
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
    </svg>
  )
}
