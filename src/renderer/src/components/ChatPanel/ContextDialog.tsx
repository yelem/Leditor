import { useEffect, useMemo, useState } from 'react'
import type { TreeNode } from '@shared/project-types'
import {
  type ContextMode,
  type WorkContext,
  MAX_INSTRUCTIONS_CHARS,
  pickState,
  setPicked
} from '@shared/context-selection'
import type { TranslationKey } from '@shared/i18n'
import { useT } from '@renderer/lib/i18n'
import { useFrameDim } from '@renderer/lib/frame-dim'
import { Icon } from '@renderer/components/common/Icon'
// The same dialog shell, cards and radio rows as the export dialog, and the
// close and small buttons of the settings.
import '@renderer/components/Export/export.css'
import '@renderer/components/Settings/settings.css'
import './context-dialog.css'

const MODES: Array<{ value: ContextMode; labelKey: TranslationKey; hintKey: TranslationKey }> = [
  { value: 'full', labelKey: 'ctx.full', hintKey: 'ctx.fullHint' },
  { value: 'summary', labelKey: 'ctx.summary', hintKey: 'ctx.summaryHint' }
]

/** Folders to show expanded at first: those with only some chapters picked. */
function partlyPicked(tree: TreeNode[], ids: ReadonlySet<string>): Set<string> {
  const out = new Set<string>()
  const walk = (nodes: TreeNode[]): void => {
    for (const n of nodes) {
      if (pickState(n, ids, false) !== 'partial') continue
      out.add(n.id)
      walk(n.children)
    }
  }
  walk(tree)
  return out
}

interface ContextDialogProps {
  tree: TreeNode[]
  activeDocId: string | null
  /** The work (top-level folder) being set up; null — chapters outside folders. */
  workName: string | null
  value: WorkContext
  onChange: (patch: Partial<WorkContext>) => void
  /** Instructions for every work of the project. */
  allInstructions: string
  onChangeAll: (text: string) => void
  /** Opened to write instructions: start in their field. */
  startInInstructions: boolean
  /** Picked chapters (without the open one) and the size of what they add. */
  chapters: Array<{ id: string; title: string }>
  chars: number
  summaries: Record<string, string>
  /** Summaries being written now: chapters done and in all. */
  progress: { done: number; total: number } | null
  canGenerate: boolean
  error: string | null
  onGenerate: () => void
  onStop: () => void
  onClose: () => void
}

/** What the assistant knows about the book besides the open chapter. */
export function ContextDialog(props: ContextDialogProps): JSX.Element {
  const { tree, activeDocId, workName, value, onChange, chapters, summaries, progress, onClose } = props
  const t = useT()
  useFrameDim(true)
  const ids = useMemo(() => new Set(value.nodeIds), [value.nodeIds])
  const [expanded, setExpanded] = useState(() => partlyPicked(tree, ids))
  const missing = chapters.filter((c) => !(c.id in summaries)).length

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const toggleFolder = (id: string): void =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })

  const renderNodes = (nodes: TreeNode[], depth: number, inherited: boolean): JSX.Element[] =>
    nodes.flatMap((node) => {
      const state = pickState(node, ids, inherited)
      const isFolder = node.type === 'folder'
      const isOpen = expanded.has(node.id)
      const row = (
        <div key={node.id} className={`assist__row${isFolder ? ' assist__row--folder' : ''}`} style={{ paddingLeft: depth * 16 }}>
          {isFolder && node.children.length > 0 ? (
            <button
              type="button"
              className="assist__toggle"
              aria-expanded={isOpen}
              aria-label={t(isOpen ? 'ctx.collapse' : 'ctx.expand')}
              onClick={() => toggleFolder(node.id)}
            >
              <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={12} />
            </button>
          ) : (
            <span className="assist__spacer" />
          )}
          <label className="assist__label" title={node.title}>
            <input
              type="checkbox"
              checked={state === 'on'}
              ref={(el) => {
                if (el) el.indeterminate = state === 'partial'
              }}
              onChange={() =>
                onChange({ nodeIds: setPicked(tree, value.nodeIds, node.id, state !== 'on') })
              }
            />
            {isFolder && <Icon name="folder" size={14} />}
            <span className="assist__name">{node.title}</span>
            {node.id === activeDocId && <span className="assist__open">{t('ctx.open')}</span>}
          </label>
        </div>
      )
      if (!isFolder || !isOpen) return [row]
      return [row, ...renderNodes(node.children, depth + 1, inherited || ids.has(node.id))]
    })

  return (
    <div className="export__backdrop" onMouseDown={onClose}>
      <div
        className="export"
        role="dialog"
        aria-modal="true"
        aria-label={t('ctx.title')}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="export__header">
          <h2 className="export__title">{t('ctx.title')}</h2>
          <button type="button" className="settings__close" onClick={onClose} aria-label={t('common.close')}>
            <Icon name="x" />
          </button>
        </header>

        <div className="export__body">
          {/* Which chapters. */}
          <div className="export__col export__col--side assist__side">
            <div className="assist__head">
              <h3 className="export__heading">{t('ctx.chapters')}</h3>
              {value.nodeIds.length > 0 && (
                <button type="button" className="settings__minor-btn" onClick={() => onChange({ nodeIds: [] })}>
                  {t('ctx.clear')}
                </button>
              )}
            </div>
            <div className="export__card assist__tree">
              <div>{renderNodes(tree, 0, false)}</div>
            </div>
            <p className="export__caption">{t('ctx.chaptersHint')}</p>
          </div>

          {/* In what form, and the user's own instructions. */}
          <div className="export__col export__col--main assist__main">
            <section>
              <h3 className="export__heading">{t('ctx.mode')}</h3>
              <div className="export__card" role="radiogroup" aria-label={t('ctx.mode')}>
                {MODES.map((m) => (
                  <label key={m.value} className="export__radio assist__mode">
                    <input
                      type="radio"
                      name="ctx-mode"
                      checked={value.mode === m.value}
                      onChange={() => onChange({ mode: m.value })}
                    />
                    <span className="assist__mode-text">
                      <span>{t(m.labelKey)}</span>
                      <span className="assist__mode-hint">{t(m.hintKey)}</span>
                    </span>
                  </label>
                ))}
              </div>
            </section>

            {value.mode === 'summary' && (
              <section>
                <div className="assist__head">
                  <h3 className="export__heading">{t('ctx.summaries')}</h3>
                  {progress ? (
                    <button type="button" className="settings__minor-btn" onClick={props.onStop}>
                      {t('chat.stopGen', progress)}
                    </button>
                  ) : (
                    chapters.length > 0 && (
                      <button
                        type="button"
                        className="settings__minor-btn"
                        disabled={!props.canGenerate}
                        title={props.canGenerate ? undefined : t('chat.configureFirst')}
                        onClick={props.onGenerate}
                      >
                        {missing > 0 ? t('ctx.create', { n: missing }) : t('ctx.recreate')}
                      </button>
                    )
                  )}
                </div>
                {chapters.length === 0 ? (
                  <p className="export__caption">{t('ctx.pickFirst')}</p>
                ) : (
                  <div className="export__card assist__summaries">
                    {chapters.map((c) => (
                      <div key={c.id} className="assist__summary">
                        <span className="assist__summary-title">{c.title}</span>
                        <span className={`assist__summary-text${summaries[c.id] ? '' : ' is-missing'}`}>
                          {summaries[c.id] || t(c.id in summaries ? 'ctx.noText' : 'ctx.noSummary')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {props.error && <p className="assist__error">{t('ctx.error', { msg: props.error })}</p>}
              </section>
            )}

            <section>
              <h3 className="export__heading">{t('ctx.instructions')}</h3>
              <p className="assist__intro">{t('ctx.instructionsHint')}</p>
              <label className="assist__field">
                <span>{workName ? t('ctx.forWork', { name: workName }) : t('ctx.forLoose')}</span>
                <textarea
                  className="assist__text"
                  maxLength={MAX_INSTRUCTIONS_CHARS}
                  value={value.instructions}
                  placeholder={t('ctx.forWorkExample')}
                  onChange={(e) => onChange({ instructions: e.target.value })}
                  autoFocus={props.startInInstructions}
                />
              </label>
              <label className="assist__field">
                <span>{t('ctx.forAll')}</span>
                <textarea
                  className="assist__text"
                  maxLength={MAX_INSTRUCTIONS_CHARS}
                  value={props.allInstructions}
                  placeholder={t('ctx.forAllExample')}
                  onChange={(e) => props.onChangeAll(e.target.value)}
                />
              </label>
            </section>
          </div>
        </div>

        <footer className="export__footer">
          <div className="export__status">
            <span className="assist__total">
              {chapters.length === 0
                ? t('ctx.totalNone')
                : t(value.mode === 'full' ? 'ctx.totalFull' : 'ctx.totalSummary', {
                    n: chapters.length,
                    chars: props.chars.toLocaleString()
                  })}
            </span>
          </div>
          <button type="button" className="btn btn--primary" onClick={onClose}>
            {t('settings.done')}
          </button>
        </footer>
      </div>
    </div>
  )
}
