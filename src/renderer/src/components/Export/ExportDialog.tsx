import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import {
  type ChapterTitleMode,
  type ExportFormat,
  type ExportGranularity,
  type ExportResult,
  type ExportStyle,
  type PageMarginsCm,
  type PageSize
} from '@shared/export-types'
import { DEFAULT_PROJECT_SETTINGS } from '@shared/project-types'
import { exportWorkId } from '@shared/export-work'
import { useProject, useSettings } from '@renderer/store'
import { findNodeTitle } from '@renderer/lib/tree'
import { type TranslationKey } from '@shared/i18n'
import { useT } from '@renderer/lib/i18n'
import { editorExportStyle } from '@renderer/lib/export-style'
import { ipcErrorText } from '@renderer/lib/ipc-error'
import { flushAll } from '@renderer/lib/flush-registry'
import { NumberField } from '@renderer/components/common/NumberField'
import { ConfirmDialog } from '@renderer/components/common/ConfirmDialog'
import { FontSelect } from '@renderer/components/common/FontSelect'
import './export.css'
import { Icon } from '@renderer/components/common/Icon'
import { useFrameDim } from '@renderer/lib/frame-dim'

export const FORMATS: Array<{ value: ExportFormat; label: string; hintKey: TranslationKey }> = [
  { value: 'docx', label: 'Word', hintKey: 'export.docxHint' },
  { value: 'epub', label: 'EPUB', hintKey: 'export.epubHint' },
  { value: 'fb2', label: 'FB2', hintKey: 'export.fb2Hint' }
]

/** Common values offered in the dropdowns, as in Word. */
const SIZE_PRESETS = [8, 9, 10, 10.5, 11, 12, 13, 14, 16, 18, 20, 24]
const LINE_PRESETS = [1, 1.15, 1.5, 2, 2.5, 3]

const TITLE_HINTS: Record<ChapterTitleMode, TranslationKey> = {
  heading: 'export.titleHint.heading',
  centered: 'export.titleHint.centered',
  none: 'export.titleHint.none'
}

const MARGIN_SIDES: Array<{ key: keyof PageMarginsCm; labelKey: TranslationKey }> = [
  { key: 'top', labelKey: 'export.marginTop' },
  { key: 'bottom', labelKey: 'export.marginBottom' },
  { key: 'left', labelKey: 'export.marginLeft' },
  { key: 'right', labelKey: 'export.marginRight' }
]

/** The first few names of a long list. */
export const shortList = (names: string[]): string =>
  names.length > 6 ? `${names.slice(0, 5).join(', ')}, … (+${names.length - 5})` : names.join(', ')

interface ExportDialogProps {
  onClose: () => void
  /** Nodes picked in the tree — enables (and preselects) the "selection" mode. */
  selectionIds?: string[]
}

export function ExportDialog({ onClose, selectionIds }: ExportDialogProps): JSX.Element {
  // The OS-drawn window frame cannot be covered by the backdrop: darken it too.
  useFrameDim(true)
  const t = useT()
  const { projectPath, activeDocId, manifest } = useProject()
  const { settings, patch } = useSettings()
  const presets = settings.exportPresets
  // A single node picked in the tree is named in the option. When it is the
  // chapter already open, the option would duplicate "Current chapter", so
  // that one is offered (and preselected) instead.
  const soleId = selectionIds?.length === 1 ? selectionIds[0] : null
  const selectionIsCurrent = soleId !== null && soleId === activeDocId
  const hasSelection = (selectionIds?.length ?? 0) > 0 && !selectionIsCurrent
  const soleTitle = soleId && manifest ? findNodeTitle(manifest.tree, soleId) : null
  const projectSettings = manifest?.settings ?? DEFAULT_PROJECT_SETTINGS
  // Typography of the output: prefilled from the editor's writing area.
  const editorStyle = (): ExportStyle => editorExportStyle(projectSettings)
  // Last export's typography wins over the editor's, so repeat exports match.
  const [style, setStyle] = useState<ExportStyle>(() => settings.exportStyle ?? editorStyle())
  const [presetId, setPresetId] = useState('')
  const [naming, setNaming] = useState(false)
  const [presetName, setPresetName] = useState('')

  // Any manual edit detaches the form from the selected preset.
  const changeStyle = (partial: Partial<ExportStyle>): void => {
    setStyle((s) => ({ ...s, ...partial }))
    setPresetId('')
  }


  const applyPreset = (id: string): void => {
    setPresetId(id)
    const preset = presets.find((p) => p.id === id)
    if (preset) setStyle(preset.style)
    else setStyle(editorStyle())
  }

  const savePreset = (): void => {
    const name = presetName.trim()
    if (!name) return
    const preset = { id: crypto.randomUUID(), name, style }
    patch({ exportPresets: [...presets, preset] })
    setPresetId(preset.id)
    setNaming(false)
    setPresetName('')
  }

  const deletePreset = (): void => {
    if (!presetId) return
    patch({ exportPresets: presets.filter((p) => p.id !== presetId) })
    setPresetId('')
  }
  const [format, setFormat] = useState<ExportFormat>('docx')
  const [granularity, setGranularity] = useState<ExportGranularity>(
    hasSelection ? 'selection' : selectionIsCurrent ? 'current' : 'project'
  )
  const [outputDir, setOutputDir] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<ExportResult | null>(null)
  const [existing, setExisting] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && existing.length === 0) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, existing])

  // Preselect the folder this work (else this project) exported to last time.
  // Each work of a project has its folder remembered apart from the others.
  const workId = useMemo(
    () => (manifest ? exportWorkId(manifest.tree, granularity, activeDocId, selectionIds) : null),
    [manifest, granularity, activeDocId, selectionIds]
  )
  const workTitle = workId ? manifest?.tree.find((n) => n.id === workId)?.title ?? null : null
  // Once the user picks a folder by hand, switching the scope keeps it.
  const pickedRef = useRef(false)
  useEffect(() => {
    if (!projectPath) return
    let cancelled = false
    window.api.export
      .lastDir(projectPath, workId)
      .then((dir) => {
        if (!cancelled && dir && !pickedRef.current) setOutputDir(dir)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [projectPath, workId])

  // Subscribe to export progress.
  useEffect(() => window.api.export.onProgress(setProgress), [])

  const pickDir = async (): Promise<void> => {
    const dir = await window.api.dialog.pickDirectory()
    if (dir) {
      pickedRef.current = true
      setOutputDir(dir)
    }
  }

  const run = async (replace = false): Promise<void> => {
    if (!projectPath || !outputDir) return
    setBusy(true)
    setError(null)
    setResult(null)
    setExisting([])
    setProgress({ done: 0, total: 1 })
    try {
      // Export reads chapters from disk: write the last edits there first.
      if (!(await flushAll())) throw new Error(t('editor.errNotWritten'))
      const res = await window.api.export.run(projectPath, {
        format,
        granularity,
        outputDir,
        currentDocId: activeDocId ?? undefined,
        nodeIds: selectionIds,
        workId,
        style,
        replace
      })
      if (res.existing.length > 0) {
        setExisting(res.existing)
        return
      }
      setResult(res)
      patch({ exportStyle: style })
    } catch (err) {
      setError(ipcErrorText(err))
    } finally {
      setBusy(false)
    }
  }

  const granularities: Array<{
    value: ExportGranularity
    label: string
    meta: string
    disabled?: boolean
  }> = [
    ...(hasSelection
      ? [
          {
            value: 'selection' as const,
            label: soleTitle
              ? t('export.selectedOne', { name: soleTitle })
              : t('export.selectionN', { n: selectionIds?.length ?? 0 }),
            meta: soleTitle ? t('export.oneFile') : t('export.filePerItem')
          }
        ]
      : []),
    { value: 'project', label: t('export.wholeProject'), meta: t('export.oneFile') },
    { value: 'perFolder', label: t('export.perFolder'), meta: t('export.filePerFolder') },
    { value: 'perChapter', label: t('export.perChapter'), meta: t('export.filePerChapter') },
    {
      value: 'current',
      label: t('export.currentOnly'),
      meta: t('export.oneFile'),
      disabled: !activeDocId
    }
  ]

  const isDocx = format === 'docx'

  const row = (label: string, control: JSX.Element, hint?: string): JSX.Element => (
    <div className="export__row">
      <span className="export__row-label">
        {label}
        {hint && <span className="export__row-hint">{hint}</span>}
      </span>
      {control}
    </div>
  )

  const switchRow = (label: string, checked: boolean, onChange: (v: boolean) => void): JSX.Element => (
    <label className="export__row export__row--switch">
      <span className="export__row-label">{label}</span>
      <input
        type="checkbox"
        role="switch"
        className="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  )

  return (
    <div className="export__backdrop" onMouseDown={onClose}>
      <div
        className="export"
        role="dialog"
        aria-modal="true"
        aria-label={t('export.title')}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="export__header">
          <h2 className="export__title">{t('export.title')}</h2>
          <button type="button" className="settings__close" onClick={onClose} aria-label={t('common.close')}>
            <Icon name="x" />
          </button>
        </header>

        <div className="export__body">
          {/* What and where. */}
          <div className="export__col export__col--side">
            <section>
              <h3 className="export__heading">{t('export.format')}</h3>
              <div className="export__tabs" role="radiogroup">
                {FORMATS.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    role="radio"
                    aria-checked={format === f.value}
                    className={`export__format${format === f.value ? ' is-active' : ''}`}
                    onClick={() => setFormat(f.value)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <p className="export__caption">
                {t(FORMATS.find((f) => f.value === format)!.hintKey)}
              </p>
            </section>

            <section>
              <h3 className="export__heading">{t('export.what')}</h3>
              <div className="export__card">
                {granularities.map((g) => (
                  <label
                    key={g.value}
                    className={`export__radio${granularity === g.value ? ' is-active' : ''}${g.disabled ? ' is-disabled' : ''}`}
                  >
                    <input
                      type="radio"
                      name="granularity"
                      checked={granularity === g.value}
                      disabled={g.disabled}
                      onChange={() => setGranularity(g.value)}
                    />
                    <span className="export__radio-label">{g.label}</span>
                    <span className="export__radio-meta">{g.meta}</span>
                  </label>
                ))}
                {granularity !== 'perChapter' &&
                  granularity !== 'current' &&
                  switchRow(t('export.partTitles'), style.partTitles, (v) => changeStyle({ partTitles: v }))}
              </div>
            </section>

            <section data-desktop>
              <h3 className="export__heading">{t('export.destination')}</h3>
              <div className="export__card export__dir">
                <Icon name="folder" className="export__dir-icon" />
                <span
                  className={`export__dir-path${outputDir ? '' : ' is-empty'}`}
                  title={outputDir || undefined}
                >
                  {outputDir ? <bdi>{outputDir}</bdi> : t('export.notChosen')}
                </span>
                <button type="button" className="settings__minor-btn" onClick={() => void pickDir()}>
                  {t('export.choose')}
                </button>
              </div>
              {workTitle && (
                <p className="export__caption">{t('export.dirForWork', { name: workTitle })}</p>
              )}
            </section>
          </div>

          {/* How it looks (DOCX/EPUB typography). */}
          <div className="export__col export__col--main">
            {format === 'fb2' ? (
              <div className="export__empty">{t('export.fb2NoStyle')}</div>
            ) : (
              <>
                <div className="export__main-head">
                  <h3 className="export__heading">{t('export.styleHeading')}</h3>
                  <div className="export__preset">
                    {naming ? (
                      <>
                        <input
                          className="export__control export__preset-field"
                          autoFocus
                          value={presetName}
                          placeholder={t('export.presetNamePlaceholder')}
                          onChange={(e) => setPresetName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') savePreset()
                            else if (e.key === 'Escape') setNaming(false)
                          }}
                        />
                        <button
                          type="button"
                          className="export__icon-btn"
                          title={t('export.presetSaveConfirm')}
                          aria-label={t('export.presetSaveConfirm')}
                          disabled={!presetName.trim()}
                          onClick={savePreset}
                        >
                          <Icon name="check" />
                        </button>
                        <button
                          type="button"
                          className="export__icon-btn"
                          title={t('common.cancel')}
                          aria-label={t('common.cancel')}
                          onClick={() => setNaming(false)}
                        >
                          <Icon name="x" />
                        </button>
                      </>
                    ) : (
                      <>
                        <select
                          className="export__control export__preset-field"
                          value={presetId}
                          title={t('export.preset')}
                          aria-label={t('export.preset')}
                          onChange={(e) => applyPreset(e.target.value)}
                        >
                          <option value="">{t('export.presetNone')}</option>
                          {presets.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="export__icon-btn"
                          title={t('export.presetSave')}
                          aria-label={t('export.presetSave')}
                          onClick={() => setNaming(true)}
                        >
                          <Icon name="plus" />
                        </button>
                        <button
                          type="button"
                          className="export__icon-btn"
                          title={presetId ? t('export.presetDelete') : t('export.styleReset')}
                          aria-label={presetId ? t('export.presetDelete') : t('export.styleReset')}
                          onClick={() => {
                            if (presetId) deletePreset()
                            else setStyle(editorStyle())
                          }}
                        >
                          <Icon name={presetId ? 'trash' : 'reset'} />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <h4 className="export__subheading">{t('export.groupText')}</h4>
                <div className="export__card">
                  {row(
                    t('settings.font'),
                    <FontSelect
                      className="export__control"
                      value={style.fontFamily}
                      onChange={(v) => changeStyle({ fontFamily: v })}
                    />
                  )}
                  {row(
                    t('export.fontSizePt'),
                    <NumberField
                      value={style.fontSizePt}
                      min={6}
                      max={72}
                      step={0.5}
                      presets={SIZE_PRESETS}
                      suffix={t('export.pt')}
                      onCommit={(v) => changeStyle({ fontSizePt: v })}
                    />
                  )}
                  {row(
                    t('export.lineSpacing'),
                    <NumberField
                      value={style.lineHeight}
                      min={1}
                      max={4}
                      step={0.05}
                      presets={LINE_PRESETS}
                      onCommit={(v) => changeStyle({ lineHeight: v })}
                    />
                  )}
                </div>

                <h4 className="export__subheading">{t('export.groupParagraphs')}</h4>
                <div className="export__card">
                  {row(
                    t('export.spaceBefore'),
                    <NumberField
                      value={style.spaceBeforePt}
                      min={0}
                      max={72}
                      step={6}
                      suffix={t('export.pt')}
                      onCommit={(v) => changeStyle({ spaceBeforePt: v })}
                    />
                  )}
                  {row(
                    t('export.spaceAfter'),
                    <NumberField
                      value={style.spaceAfterPt}
                      min={0}
                      max={72}
                      step={6}
                      suffix={t('export.pt')}
                      onCommit={(v) => changeStyle({ spaceAfterPt: v })}
                    />
                  )}
                  {switchRow(t('appearance.firstLineIndent'), style.firstLineIndent, (v) =>
                    changeStyle({ firstLineIndent: v })
                  )}
                  {switchRow(t('export.justify'), style.justify, (v) => changeStyle({ justify: v }))}
                  {switchRow(t('export.hyphenation'), style.hyphenation, (v) =>
                    changeStyle({ hyphenation: v })
                  )}
                  {row(
                    t('export.chapterTitle'),
                    <select
                      className="export__control"
                      value={style.chapterTitle}
                      onChange={(e) => changeStyle({ chapterTitle: e.target.value as ChapterTitleMode })}
                    >
                      <option value="heading">{t(isDocx ? 'export.titleHeading' : 'export.titleHeadingBook')}</option>
                      <option value="centered">{t('export.titleCentered')}</option>
                      <option value="none">{t('export.titleNone')}</option>
                    </select>,
                    t(
                      style.chapterTitle === 'heading' && !isDocx
                        ? 'export.titleHint.contents'
                        : TITLE_HINTS[style.chapterTitle]
                    )
                  )}
                </div>

                {isDocx && (
                  <>
                    <h4 className="export__subheading">{t('export.groupPage')}</h4>
                    <div className="export__card">
                      {row(
                        t('export.pageSize'),
                        <select
                          className="export__control"
                          value={style.pageSize}
                          onChange={(e) => changeStyle({ pageSize: e.target.value as PageSize })}
                        >
                          <option value="a4">A4</option>
                          <option value="a5">A5</option>
                          <option value="letter">Letter</option>
                        </select>
                      )}
                      {MARGIN_SIDES.map(({ key, labelKey }) => (
                        <Fragment key={key}>
                          {row(
                            t(labelKey),
                            <NumberField
                              value={style.margins[key]}
                              min={0}
                              max={10}
                              step={0.5}
                              suffix={t('export.cm')}
                              onCommit={(v) => changeStyle({ margins: { ...style.margins, [key]: v } })}
                            />
                          )}
                        </Fragment>
                      ))}
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </div>

        <footer className="export__footer">
          <div className="export__status">
            {busy && progress ? (
              <>
                <div className="export__progress">
                  <div
                    className="export__progress-fill"
                    style={{
                      width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%`
                    }}
                  />
                </div>
                <span className="export__muted">
                  {t('export.progress', { done: progress.done, total: progress.total })}
                </span>
              </>
            ) : error ? (
              <span className="export__error">{error}</span>
            ) : result ? (
              <span className="export__ok">
                <Icon name="check" />
                {t('export.doneN', { n: result.files.length })}
                <button
                  type="button"
                  className="export__link"
                  data-desktop
                  onClick={() => void window.api.dialog.openPath(outputDir)}
                >
                  {t('export.openFolder')}
                </button>
                {result.unreviewed.length > 0 && (
                  <span className="export__muted">{t('export.unreviewed', { list: shortList(result.unreviewed) })}</span>
                )}
              </span>
            ) : null}
          </div>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.close')}
          </button>
          <button
            type="button"
            className="btn btn--primary export__run"
            disabled={busy || !outputDir || !projectPath}
            onClick={() => void run()}
          >
            {busy ? t('export.running') : t('export.run')}
          </button>
        </footer>
      </div>
      {existing.length > 0 && (
        <ConfirmDialog
          title={t('export.existingTitle')}
          message={t('export.existing', { list: shortList(existing) })}
          confirmLabel={t('export.replace')}
          onConfirm={() => void run(true)}
          onCancel={() => setExisting([])}
        />
      )}
    </div>
  )
}
