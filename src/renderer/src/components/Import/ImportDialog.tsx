import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { TranslationKey } from '@shared/i18n'
import { useProject, useUi } from '@renderer/store'
import { useT } from '@renderer/lib/i18n'
import { ipcErrorText } from '@renderer/lib/ipc-error'
import { flushAll } from '@renderer/lib/flush-registry'
import { useFrameDim } from '@renderer/lib/frame-dim'
import { preparePicture } from '@renderer/components/Editor/image'
import { Icon } from '@renderer/components/common/Icon'
import { IMPORT_ACCEPT, ImportError, type ImportErrorCode, canImport, parseBookFile } from '@renderer/lib/import'
import { TEXT_ENCODINGS } from '@renderer/lib/import/encoding'
import { isIndented, pictureKeys } from '@renderer/lib/import/finish'
import {
  type PlanNode,
  type ReadFile,
  type SplitDepth,
  buildPlan,
  indentMode,
  isPicked,
  planLeaves,
  readOutline,
  toImport
} from './import-plan'
import '../Export/export.css'
import '../ChatPanel/context-dialog.css'
import './import.css'

interface Source {
  id: string
  name: string
  bytes: Uint8Array | null
  read: ReadFile | null
  error: TranslationKey | null
}

const ERRORS: Record<ImportErrorCode, TranslationKey> = {
  unsupported: 'import.errUnsupported',
  damaged: 'import.errDamaged',
  protected: 'import.errProtected',
  empty: 'import.errEmpty',
  tooBig: 'import.errTooBig',
  oldWord: 'import.errOldWord'
}

const ENCODING_NAMES: Partial<Record<string, string>> = {
  'utf-8': 'UTF-8',
  'utf-16le': 'UTF-16 LE',
  'utf-16be': 'UTF-16 BE',
  'windows-1251': 'Windows-1251',
  'koi8-u': 'KOI8',
  ibm866: 'DOS (866)',
  'x-mac-cyrillic': 'Mac Cyrillic',
  'windows-1252': 'Windows-1252',
  'windows-1250': 'Windows-1250',
  'windows-1253': 'Windows-1253',
  'windows-1254': 'Windows-1254',
  gb18030: 'GB18030',
  shift_jis: 'Shift JIS',
  'euc-kr': 'EUC-KR'
}

/** Let the page draw between two long steps. */
const breathe = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

async function readSource(id: string, name: string, bytes: Uint8Array, encoding?: string): Promise<Source> {
  try {
    const parsed = await parseBookFile(name, bytes, encoding)
    return { id, name, bytes, read: readOutline(id, parsed), error: null }
  } catch (err) {
    // A reader that met something it did not expect: the file is not as it should be.
    if (!(err instanceof ImportError)) console.warn('Import failed', err)
    return { id, name, bytes, read: null, error: ERRORS[err instanceof ImportError ? err.code : 'damaged'] }
  }
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export function ImportDialog({ onClose }: { onClose: () => void }): JSX.Element {
  useFrameDim(true)
  const t = useT()
  const { projectPath, manifest, showImported } = useProject()
  const { importFiles } = useUi()

  const [sources, setSources] = useState<Source[]>([])
  const [reading, setReading] = useState(false)
  const [title, setTitle] = useState<string | null>(null)
  const [toNew, setToNew] = useState(!projectPath)
  const [depth, setDepth] = useState<SplitDepth>(null)
  const [indent, setIndent] = useState<boolean | null>(null)
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set())
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [lostPictures, setLostPictures] = useState(0)
  const pickerRef = useRef<HTMLInputElement>(null)
  const nextId = useRef(0)

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, busy])

  const add = useCallback(async (list: File[]): Promise<void> => {
    if (list.length === 0) return
    setReading(true)
    setError(null)
    // Chapters in files of their own are named to sort: "2" goes before "10".
    const sorted = [...list].sort((a, b) => byName.compare(a.name, b.name))
    for (const file of sorted) {
      await breathe()
      const id = `f${nextId.current++}`
      let made: Source
      if (!canImport(file.name)) made = { id, name: file.name, bytes: null, read: null, error: ERRORS.unsupported }
      else {
        try {
          made = await readSource(id, file.name, new Uint8Array(await file.arrayBuffer()))
        } catch {
          made = { id, name: file.name, bytes: null, read: null, error: ERRORS.damaged }
        }
      }
      setSources((all) => [...all, made])
    }
    setReading(false)
  }, [])

  // Files dropped on the window come with the dialog.
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    void add(importFiles)
  }, [add, importFiles])

  const files = useMemo(() => sources.flatMap((s) => (s.read ? [s.read] : [])), [sources])
  const plan = useMemo(
    () =>
      buildPlan(files, depth, {
        before: t('import.before'),
        untitled: (n) => t('import.chapterN', { n })
      }),
    [files, depth, t]
  )
  const missing = files.reduce((n, f) => n + (f.parsed.missing ?? 0), 0)
  const leaves = useMemo(() => planLeaves(plan), [plan])
  const picked = leaves.filter((n) => isPicked(n, flipped))
  const words = picked.reduce((n, c) => n + c.words, 0)
  const levels = Math.min(4, Math.max(0, ...files.map((f) => f.outline.levels.length)))

  const bookTitle =
    title ?? (files.length === 1 ? files[0].outline.title || files[0].parsed.name : files.length > 1 ? t('import.newBook') : '')
  const indentOn = indent ?? files.some((f) => isIndented(f.parsed.blocks))
  const text = files.length === 1 && files[0].parsed.encoding ? files[0] : null

  const setEncoding = async (encoding: string): Promise<void> => {
    const source = sources.find((s) => s.id === text?.id)
    if (!source?.bytes) return
    const next = await readSource(source.id, source.name, source.bytes, encoding)
    setFlipped(new Set())
    setSources((all) => all.map((s) => (s.id === source.id ? next : s)))
  }

  const changeDepth = (value: string): void => {
    setDepth(value === '' ? null : Number(value))
    setFlipped(new Set())
    setClosed(new Set())
  }

  const setPicked = (node: PlanNode, on: boolean): void => {
    const changed = planLeaves([node]).filter((n) => isPicked(n, flipped) !== on)
    setFlipped((prev) => {
      const next = new Set(prev)
      for (const n of changed) if (!next.delete(n.key)) next.add(n.key)
      return next
    })
  }

  const run = async (): Promise<void> => {
    if (picked.length === 0 || busy) return
    setBusy(true)
    setError(null)
    try {
      if (!(await flushAll())) throw new Error(t('editor.errNotWritten'))
      const name = bookTitle.trim() || t('import.newBook')
      const target =
        toNew || !projectPath || !manifest ? await window.api.project.create(name) : { projectPath, manifest }
      if (!target) return

      // Pictures of the chapters taken, each stored once.
      const wanted = new Map<string, Blob>()
      for (const n of picked) {
        const { notes, images } = n.file.parsed
        for (const key of pictureKeys([...n.blocks, ...[...notes.values()].flat()])) {
          const blob = images.get(key)
          if (blob) wanted.set(`${n.file.id}\n${key}`, blob)
        }
      }
      const stored = new Map<string, { src: string; width: number; height: number }>()
      let done = 0
      let lost = 0
      for (const [key, blob] of wanted) {
        setProgress({ done: done++, total: wanted.size })
        try {
          const saved = await window.api.project.saveImage(target.projectPath, await preparePicture(blob))
          stored.set(key, saved)
        } catch {
          lost++
        }
      }
      setProgress(null)

      const nodes = toImport(
        plan,
        flipped,
        indentMode(files, indentOn),
        (file, key) => stored.get(`${file.id}\n${key}`) ?? null
      )
      const result = await window.api.project.importBook(target.projectPath, name, nodes)
      showImported({ projectPath: target.projectPath, manifest: result.manifest }, result.firstDocId)
      if (lost > 0) setLostPictures(lost)
      else onClose()
    } catch (err) {
      setError(ipcErrorText(err))
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  const renderRows = (nodes: PlanNode[], level: number): JSX.Element[] =>
    nodes.flatMap((node) => {
      const isPart = node.children.length > 0
      const inside = planLeaves([node])
      const on = inside.filter((n) => isPicked(n, flipped)).length
      const isOpen = !closed.has(node.key)
      const row = (
        <div key={node.key} className={`import__row${on === 0 ? ' is-off' : ''}`} style={{ paddingLeft: level * 18 }}>
          {isPart ? (
            <button
              type="button"
              className="assist__toggle"
              aria-expanded={isOpen}
              aria-label={t(isOpen ? 'ctx.collapse' : 'ctx.expand')}
              onClick={() =>
                setClosed((prev) => {
                  const next = new Set(prev)
                  if (!next.delete(node.key)) next.add(node.key)
                  return next
                })
              }
            >
              <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={12} />
            </button>
          ) : (
            <span className="assist__spacer" />
          )}
          <label className="assist__label import__label" title={node.title}>
            <input
              type="checkbox"
              checked={on === inside.length}
              ref={(el) => {
                if (el) el.indeterminate = on > 0 && on < inside.length
              }}
              onChange={() => setPicked(node, on !== inside.length)}
            />
            {isPart && <Icon name="folder" size={14} />}
            <span className="import__name">{node.title}</span>
            <span className="import__snippet">{node.snippet}</span>
            <span className="import__words">{node.words.toLocaleString()}</span>
          </label>
        </div>
      )
      return isPart && isOpen ? [row, ...renderRows(node.children, level + 1)] : [row]
    })

  const finished = lostPictures > 0
  const hasFiles = sources.length > 0

  return (
    <div className="export__backdrop" onMouseDown={() => !busy && onClose()}>
      <div
        className="export import"
        role="dialog"
        aria-modal="true"
        aria-label={t('import.title')}
        onMouseDown={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          e.stopPropagation()
          setOver(false)
          if (!busy && !finished) void add(Array.from(e.dataTransfer.files))
        }}
      >
        <header className="export__header">
          <h2 className="export__title">{t('import.title')}</h2>
          <button type="button" className="settings__close" onClick={onClose} disabled={busy} aria-label={t('common.close')}>
            <Icon name="x" />
          </button>
        </header>

        <input
          ref={pickerRef}
          type="file"
          accept={IMPORT_ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            const list = Array.from(e.target.files ?? [])
            e.target.value = ''
            void add(list)
          }}
        />

        {!hasFiles ? (
          <div className="import__start">
            <button
              type="button"
              className={`import__drop${over ? ' is-over' : ''}`}
              disabled={reading}
              onClick={() => pickerRef.current?.click()}
            >
              <Icon name="file" size={28} />
              <span className="import__drop-title">{reading ? t('import.reading') : t('import.drop')}</span>
              <span className="import__drop-hint">{t('import.formats')}</span>
              <span className="import__drop-hint">{t('import.several')}</span>
            </button>
          </div>
        ) : (
          <div className="export__body">
            <div className="export__col export__col--side">
              <section>
                <div className="assist__head">
                  <h3 className="export__heading">{t('import.files')}</h3>
                  <button
                    type="button"
                    className="export__icon-btn"
                    title={t('import.addFiles')}
                    aria-label={t('import.addFiles')}
                    disabled={busy || finished}
                    onClick={() => pickerRef.current?.click()}
                  >
                    <Icon name="plus" />
                  </button>
                </div>
                <div className={`export__card import__files${over ? ' is-over' : ''}`}>
                  {sources.map((s) => (
                    <div key={s.id} className="import__file">
                      <span className="import__file-text">
                        <span className="import__file-name" title={s.name}>
                          {s.name}
                        </span>
                        {s.error && <span className="import__file-error">{t(s.error)}</span>}
                      </span>
                      <button
                        type="button"
                        className="export__icon-btn"
                        title={t('import.removeFile')}
                        aria-label={t('import.removeFile')}
                        disabled={busy || finished}
                        onClick={() => setSources((all) => all.filter((x) => x.id !== s.id))}
                      >
                        <Icon name="x" size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              </section>

              <section>
                <h3 className="export__heading">{t('import.bookTitle')}</h3>
                <input
                  className="export__control import__wide"
                  value={bookTitle}
                  aria-label={t('import.bookTitle')}
                  maxLength={200}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </section>

              {projectPath && manifest && (
                <section>
                  <h3 className="export__heading">{t('import.where')}</h3>
                  <div className="export__card">
                    {[false, true].map((isNew) => (
                      <label key={String(isNew)} className={`export__radio${toNew === isNew ? ' is-active' : ''}`}>
                        <input type="radio" name="import-where" checked={toNew === isNew} onChange={() => setToNew(isNew)} />
                        <span className="export__radio-label">
                          {isNew ? t('import.toNew') : t('import.toCurrent', { name: manifest.title })}
                        </span>
                      </label>
                    ))}
                  </div>
                </section>
              )}

              <section>
                <h3 className="export__heading">{t('import.text')}</h3>
                <div className="export__card">
                  <div className="export__row">
                    <span className="export__row-label">{t('import.split')}</span>
                    <select
                      className="export__control import__select"
                      value={depth === null ? '' : String(depth)}
                      aria-label={t('import.split')}
                      onChange={(e) => changeDepth(e.target.value)}
                    >
                      <option value="">{t('import.splitAuto')}</option>
                      {Array.from({ length: levels }, (_, i) => (
                        <option key={i + 1} value={i + 1}>
                          {t('import.splitLevels', { n: i + 1 })}
                        </option>
                      ))}
                      <option value="0">{t('import.splitNone')}</option>
                    </select>
                  </div>
                  {text && (
                    <div className="export__row">
                      <span className="export__row-label">{t('import.encoding')}</span>
                      <select
                        className="export__control import__select"
                        value={text.parsed.encoding}
                        aria-label={t('import.encoding')}
                        onChange={(e) => void setEncoding(e.target.value)}
                      >
                        {TEXT_ENCODINGS.map((e) => (
                          <option key={e} value={e}>
                            {ENCODING_NAMES[e] ?? e}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <label className="export__row export__row--switch">
                    <span className="export__row-label">{t('import.indent')}</span>
                    <input
                      type="checkbox"
                      role="switch"
                      className="switch"
                      checked={indentOn}
                      onChange={(e) => setIndent(e.target.checked)}
                    />
                  </label>
                </div>
              </section>
            </div>

            <div className="import__main">
              <h3 className="export__heading">{t('import.chapters')}</h3>
              {plan.length > 0 ? (
                <div className="export__card import__tree">{renderRows(plan, 0)}</div>
              ) : (
                <div className="export__empty">{t(reading ? 'import.reading' : 'import.nothing')}</div>
              )}
            </div>
          </div>
        )}

        <footer className="export__footer">
          <div className="export__status">
            {error ? (
              <span className="export__error">{error}</span>
            ) : finished ? (
              <span className="export__muted">{t('import.lostPictures', { n: lostPictures })}</span>
            ) : progress ? (
              <>
                <div className="export__progress">
                  <div className="export__progress-fill" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
                </div>
                <span className="export__muted">{t('import.pictures', progress)}</span>
              </>
            ) : picked.length > 0 ? (
              <span className="export__muted">
                {t('import.total', { n: picked.length.toLocaleString(), words: words.toLocaleString() })}
                {missing > 0 && ` ${t('import.missing', { n: missing })}`}
              </span>
            ) : null}
          </div>
          {finished ? (
            <button type="button" className="btn btn--primary" onClick={onClose}>
              {t('common.close')}
            </button>
          ) : (
            <>
              <button type="button" className="btn" onClick={onClose} disabled={busy}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn--primary export__run"
                disabled={busy || reading || picked.length === 0}
                onClick={() => void run()}
              >
                {t(busy ? 'import.running' : 'import.run')}
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  )
}
