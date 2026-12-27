import { useEffect, useMemo, useRef, useState } from 'react'
import { CARD_KINDS, type CardKind, type StoryCard, cardInWork } from '@shared/card-types'
import type { ProjectManifest } from '@shared/project-types'
import { useCards } from '@renderer/store'
import { documentsWithPath } from '@renderer/lib/tree'
import { useT } from '@renderer/lib/i18n'
import { Icon } from '@renderer/components/common/Icon'
import { KIND_ICONS } from '@renderer/components/Cards/card-labels'
import { inkColor } from './ink'

interface PickerProps {
  what: 'card' | 'chapter'
  manifest: ProjectManifest
  workId: string
  /** Cards or chapters already on this canvas: marked, and may be put again. */
  placed: ReadonlySet<string>
  onPick: (id: string) => void
  onNew: (kind: CardKind, name: string) => void
}

/** A card or a chapter to put on the canvas: found by name, or a new card. */
export function Picker({ what, manifest, workId, placed, onPick, onNew }: PickerProps): JSX.Element {
  const t = useT()
  const { cards } = useCards()
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => inputRef.current?.focus(), [])

  const list = useMemo(() => {
    if (what === 'chapter') {
      const docs = documentsWithPath(manifest.tree)
      // Chapters of this canvas's own work come first.
      const work = manifest.tree.find((n) => n.id === workId)
      const own = new Set(work ? documentsWithPath([work]).map((d) => d.id) : [])
      return [...docs.filter((d) => own.has(d.id)), ...docs.filter((d) => !own.has(d.id))].map((d) => ({
        id: d.id,
        title: d.title,
        detail: d.path,
        kind: null as CardKind | null
      }))
    }
    return cards
      .filter((c: StoryCard) => placed.has(c.id) || cardInWork(c, workId, manifest.tree, manifest.trash))
      .map((c) => ({ id: c.id, title: c.name || t('card.unnamed'), detail: c.aliases.join(', '), kind: c.kind as CardKind | null }))
      .sort((a, b) => a.title.localeCompare(b.title))
  }, [what, manifest, workId, cards, placed, t])

  const q = query.trim().toLowerCase()
  const shown = q ? list.filter((i) => `${i.title} ${i.detail}`.toLowerCase().includes(q)) : list

  return (
    <div className="cv-picker">
      <input
        ref={inputRef}
        className="cv-picker__search"
        value={query}
        placeholder={t(what === 'card' ? 'canvas.findCard' : 'canvas.findChapter')}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          e.preventDefault()
          if (shown[0]) onPick(shown[0].id)
          else if (what === 'card' && query.trim()) onNew('character', query.trim())
        }}
        spellCheck={false}
      />
      <div className="cv-picker__list">
        {shown.map((i) => (
          <button key={i.id} type="button" className="cv-picker__row" onClick={() => onPick(i.id)} title={i.detail || undefined}>
            <Icon name={i.kind ? KIND_ICONS[i.kind] : 'file'} size={14} />
            <span className="cv-picker__title">{i.title}</span>
            {placed.has(i.id) && <span className="cv-picker__mark">{t('canvas.placed')}</span>}
          </button>
        ))}
        {shown.length === 0 && (
          <div className="cv-picker__empty">
            {t(list.length > 0 ? 'canvas.nothingFound' : what === 'card' ? 'canvas.noCards' : 'canvas.noChapters')}
          </div>
        )}
      </div>
      {what === 'card' && (
        <div className="cv-picker__new">
          <span className="cv-picker__caption">{t('canvas.newCard')}</span>
          <div className="cv-picker__kinds">
            {CARD_KINDS.map((k) => (
              <NewKind key={k} kind={k} label={t(`card.kind.${k}`)} onClick={() => onNew(k, query.trim())} />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function NewKind({ kind, label, onClick }: { kind: CardKind; label: string; onClick: () => void }): JSX.Element {
  const { kinds } = useCards()
  return (
    <button type="button" className="cv-picker__kind" onClick={onClick}>
      <span style={{ color: inkColor(kinds[kind].color) }}>
        <Icon name={KIND_ICONS[kind]} size={14} />
      </span>
      {label}
    </button>
  )
}
