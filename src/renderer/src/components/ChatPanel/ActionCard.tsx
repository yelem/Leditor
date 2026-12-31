import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import type { ChatActionResult, GrammarEdit } from '@shared/ai-types'
import { type StoryCard, findCardByName, workOf } from '@shared/card-types'
import { type ChatAction, addToCard, cardAdditions, cardFields, findChapter } from '@shared/chat-actions'
import type { ExportFormat } from '@shared/export-types'
import { isSmallEdit } from '@shared/small-edit'
import { exportWorkId } from '@shared/export-work'
import { DEFAULT_PROJECT_SETTINGS } from '@shared/project-types'
import { putCard, useProject, useSettings } from '@renderer/store'
import { documentsWithPath, findNode } from '@renderer/lib/tree'
import { editorExportStyle } from '@renderer/lib/export-style'
import { flushAll } from '@renderer/lib/flush-registry'
import { ipcErrorText } from '@renderer/lib/ipc-error'
import { useT } from '@renderer/lib/i18n'
import { Icon, type IconName } from '@renderer/components/common/Icon'
import { KIND_ICONS } from '@renderer/components/Cards/card-labels'
import { openCardsDialog } from '@renderer/components/Cards/cards-ui'
import { useFieldNames, useWork } from '@renderer/components/Cards/use-work'
import { giveTask } from '@renderer/components/Editor/editor-tasks'
import { ConfirmDialog } from '@renderer/components/common/ConfirmDialog'
import { FORMATS } from '@renderer/components/Export/ExportDialog'
import { takeFresh } from './chat-store'

function Card({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }): JSX.Element {
  return (
    <section className="act" aria-label={title}>
      <h3 className="act__title">
        <Icon name={icon} size={14} />
        <span>{title}</span>
      </h3>
      {children}
    </section>
  )
}

interface PartProps {
  result: ChatActionResult | undefined
  onResult: (result: ChatActionResult) => void
}

/** Edits of the chapter (null: a check of the whole of it), shown in its text. */
function EditsCard({
  edits: offered,
  spaces,
  docId,
  auto,
  result,
  onResult
}: PartProps & {
  edits: GrammarEdit[] | null
  spaces?: boolean
  docId: string | null
  /** The reply has just come: no click is needed while the chapter is open. */
  auto: () => boolean
}): JSX.Element {
  const t = useT()
  const { manifest, activeDocId, canvasId, combinedScope, boardScope, selectDocument } = useProject()
  const edits = useMemo(() => offered?.filter(isSmallEdit) ?? null, [offered])
  const [busy, setBusy] = useState(false)
  const chapter = manifest && docId ? findNode(manifest.tree, docId) : null
  const onScreen = docId === activeDocId && !canvasId && !combinedScope && !boardScope

  const run = useCallback(async (): Promise<void> => {
    if (!docId || (edits?.length === 0 && !spaces)) return
    setBusy(true)
    if (!onScreen) selectDocument(docId)
    const placed = await giveTask({ docId, edits, spaces })
    setBusy(false)
    if (placed) onResult({ ...placed, left: (offered?.length ?? 0) - (edits?.length ?? 0) })
  }, [docId, offered, edits, spaces, onScreen, selectDocument, onResult])

  useEffect(() => {
    if (auto() && !result && chapter && onScreen) void run()
    // Once, when the reply appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const { added = 0, missed = 0, left = (offered?.length ?? 0) - (edits?.length ?? 0) } = result ?? {}
  return (
    <Card icon="pencil" title={t(edits ? 'act.edits' : 'act.check')}>
      {chapter && <p className="act__line act__line--name">{chapter.title}</p>}
      {result ? (
        <>
          {(added > 0 || missed === 0) && (
            <p className="act__line">{added > 0 ? t('act.placed', { n: added }) : t(edits ? 'act.noSpaces' : 'act.clean')}</p>
          )}
          {missed > 0 && <p className="act__line act__line--faint">{t('act.missed', { n: missed })}</p>}
        </>
      ) : !chapter ? (
        <p className="act__line act__line--faint">{t('act.noChapter')}</p>
      ) : edits?.length === 0 && !spaces ? null : (
        <div className="act__buttons">
          <button type="button" className="settings__minor-btn" disabled={busy} onClick={() => void run()}>
            {!edits ? t('act.runCheck') : edits.length > 0 ? t('act.show', { n: edits.length }) : t('act.findSpaces')}
          </button>
        </div>
      )}
      {left > 0 && <p className="act__line act__line--faint">{t('act.keptStyle', { n: left })}</p>}
    </Card>
  )
}

function StoryCardCard({
  action,
  result,
  onResult
}: PartProps & { action: Extract<ChatAction, { do: 'card' }> }): JSX.Element {
  const t = useT()
  const { id: workId, cards, all } = useWork()
  const names = useFieldNames()
  const { kind } = action
  const existing = useMemo(
    () => findCardByName(cards.filter((c) => c.kind === kind), action.name),
    [cards, kind, action.name]
  )
  const made = result?.cardId ? all.cards.find((c) => c.id === result.cardId) : undefined
  const fields = useMemo(() => cardFields(action.fields, names[kind]), [action.fields, names, kind])
  // What it adds is counted against the card as it was: not once it is added.
  const more = useMemo(
    () => (existing && !result ? cardAdditions(existing, action, fields) : { aliases: action.aliases, fields }),
    [existing, result, action, fields]
  )
  const rows = names[kind].filter((f) => more.fields[f.id])
  const nothing = !!existing && !result && rows.length === 0 && more.aliases.length === 0

  const save = (): void => {
    const card: StoryCard = existing
      ? addToCard(existing, more)
      : { id: crypto.randomUUID(), kind, name: action.name, aliases: action.aliases, workId, image: null, fields, sources: [] }
    putCard(card)
    onResult({ cardId: card.id })
  }

  return (
    <Card icon={KIND_ICONS[kind]} title={made?.name ?? existing?.name ?? action.name}>
      {more.aliases.length > 0 && <p className="act__line act__line--faint">{more.aliases.join(', ')}</p>}
      {rows.length > 0 && (
        <dl className="act__fields">
          {rows.map((f) => (
            <div key={f.id}>
              <dt>{f.label}</dt>
              <dd>{more.fields[f.id]}</dd>
            </div>
          ))}
        </dl>
      )}
      {nothing && <p className="act__line act__line--faint">{t('act.cardSame')}</p>}
      {result && !made ? (
        <p className="act__line act__line--faint">{t('act.cardGone')}</p>
      ) : (
        <div className="act__buttons">
          {made || nothing ? (
            <button
              type="button"
              className="settings__minor-btn"
              onClick={() => openCardsDialog({ type: 'card', id: (made ?? existing)?.id ?? null })}
            >
              {t('act.cardOpen')}
            </button>
          ) : (
            <button type="button" className="settings__minor-btn" disabled={!all.ready} onClick={save}>
              {t(existing ? 'act.cardAdd' : 'act.cardCreate')}
            </button>
          )}
        </div>
      )}
    </Card>
  )
}

function ExportCard({
  action,
  docId
}: {
  action: Extract<ChatAction, { do: 'export' }>
  docId: string | null
}): JSX.Element {
  const t = useT()
  const { projectPath, manifest, activeDocId } = useProject()
  const { settings } = useSettings()
  const { id: workId } = useWork()
  const [format, setFormat] = useState<ExportFormat>(action.format ?? 'docx')
  const [picked, setPicked] = useState<string | null>(null)
  const [dir, setDir] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [existing, setExisting] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)

  const chapters = useMemo(() => {
    const tree = manifest?.tree ?? []
    return documentsWithPath(tree).filter((d) => workOf(tree, d.id) === workId)
  }, [manifest, workId])
  const chosen =
    [picked, findChapter(chapters, action.chapter)?.id, docId, activeDocId].find((id) => chapters.some((c) => c.id === id)) ??
    chapters[0]?.id ??
    null

  // The folder this book was exported to last time.
  const folderOf = manifest ? exportWorkId(manifest.tree, 'current', chosen) : null
  useEffect(() => {
    if (!projectPath) return
    let cancelled = false
    window.api.export
      .lastDir(projectPath, folderOf)
      .then((last) => !cancelled && setDir((now) => now ?? (last || null)))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [projectPath, folderOf])

  // Another chapter or format is another file.
  useEffect(() => {
    setSaved(false)
    setError(null)
  }, [chosen, format, dir])

  const pickDir = async (): Promise<void> => {
    const next = await window.api.dialog.pickDirectory()
    if (next) setDir(next)
  }
  const run = async (replace = false): Promise<void> => {
    if (!projectPath || !dir || !chosen) return
    setBusy(true)
    setError(null)
    setExisting([])
    try {
      // Export reads chapters from disk: write the last edits there first.
      if (!(await flushAll())) throw new Error(t('editor.errNotWritten'))
      const result = await window.api.export.run(projectPath, {
        format,
        granularity: 'current',
        outputDir: dir,
        currentDocId: chosen,
        workId: folderOf,
        style: settings.exportStyle ?? editorExportStyle(manifest?.settings ?? DEFAULT_PROJECT_SETTINGS),
        replace
      })
      if (result.existing.length > 0) setExisting(result.existing)
      else setSaved(true)
    } catch (err) {
      setError(ipcErrorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card icon="file" title={t('act.export')}>
      <select
        className="act__chapter"
        aria-label={t('act.chapter')}
        value={chosen ?? ''}
        disabled={busy}
        onChange={(e) => setPicked(e.target.value)}
      >
        {chapters.map((c) => (
          <option key={c.id} value={c.id}>
            {c.title}
          </option>
        ))}
      </select>
      <div className="export__tabs" role="radiogroup" aria-label={t('export.format')}>
        {FORMATS.map((f) => (
          <button
            key={f.value}
            type="button"
            role="radio"
            aria-checked={format === f.value}
            className={`export__format${format === f.value ? ' is-active' : ''}`}
            disabled={busy}
            onClick={() => setFormat(f.value)}
          >
            {f.label}
          </button>
        ))}
      </div>
      <div className="act__dir">
        <Icon name="folder" size={14} />
        <span className={`export__dir-path${dir ? '' : ' is-empty'}`} title={dir ?? undefined}>
          {/* Shown from its end, and the marks keep the slashes in place. */}
          {dir ? <bdi dir="ltr">{dir}</bdi> : t('export.notChosen')}
        </span>
        <button type="button" className="settings__minor-btn" disabled={busy} onClick={() => void pickDir()}>
          {t('export.choose')}
        </button>
      </div>
      {error && (
        <p className="act__line act__line--error" role="alert">
          {error}
        </p>
      )}
      {saved && (
        <p className="act__line" role="status">
          {t('act.exported')}
        </p>
      )}
      {existing.length > 0 && (
        <ConfirmDialog
          title={t('export.existingTitle')}
          message={t('export.existing', { list: existing.join(', ') })}
          confirmLabel={t('export.replace')}
          onConfirm={() => void run(true)}
          onCancel={() => setExisting([])}
        />
      )}
      <div className="act__buttons">
        {saved && dir ? (
          <button type="button" className="settings__minor-btn" onClick={() => void window.api.dialog.openPath(dir)}>
            {t('export.openFolder')}
          </button>
        ) : (
          <button type="button" className="settings__minor-btn" disabled={busy || !dir || !chosen} onClick={() => void run()}>
            {t(busy ? 'export.running' : 'export.run')}
          </button>
        )}
      </div>
    </Card>
  )
}

interface ActionCardsProps {
  actions: ChatAction[]
  /** The conversation and the number of the reply in it. */
  path: string
  workId: string
  index: number
  docId: string | null
  done: Record<number, ChatActionResult> | undefined
  onResult: (action: number, result: ChatActionResult) => void
  onGrow: () => void
}

/** What the assistant offers to do, under its reply. */
export function ActionCards({ actions, path, workId, index, docId, done, onResult, onGrow }: ActionCardsProps): JSX.Element {
  const t = useT()
  useLayoutEffect(() => onGrow(), [actions, done, onGrow])
  const auto = useCallback(() => takeFresh(path, workId, index), [path, workId, index])
  return (
    <>
      {actions.map((action, i) => {
        const part: PartProps = { result: done?.[i], onResult: (result) => onResult(i, result) }
        switch (action.do) {
          case 'edit':
          case 'proofread':
            return (
              <EditsCard
                key={i}
                edits={action.do === 'edit' ? action.edits : null}
                spaces={action.do === 'edit' && action.spaces}
                docId={docId}
                auto={auto}
                {...part}
              />
            )
          case 'card':
            return <StoryCardCard key={i} action={action} {...part} />
          case 'export':
            return <ExportCard key={i} action={action} docId={docId} />
          default:
            return (
              <p key={i} className="act__broken">
                {t('act.broken')}
              </p>
            )
        }
      })}
    </>
  )
}
