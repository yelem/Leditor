import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import {
  type CardKind,
  type StoryCard,
  CARD_KINDS,
  MAX_FIELD_CHARS,
  MAX_NAME_CHARS,
  foldText,
  workOf
} from '@shared/card-types'
import { imageUrl } from '@shared/image-types'
import type { CanvasPlace } from '@shared/canvas-types'
import { putCard, removeCard, useAssistant, useCards, useProject } from '@renderer/store'
import { findNode, findNodeTitle } from '@renderer/lib/tree'
import { flushAll, registerKeeper } from '@renderer/lib/flush-registry'
import { ipcErrorText } from '@renderer/lib/ipc-error'
import { useT } from '@renderer/lib/i18n'
import { ConfirmDialog } from '@renderer/components/common/ConfirmDialog'
import { Icon } from '@renderer/components/common/Icon'
import { preparePicture } from '@renderer/components/Editor/image'
import { inkColor, tint } from '@renderer/components/Canvas/ink'
import { KIND_ICONS, fieldLabel } from './card-labels'
import { type CardsDialog, openCardsDialog } from './cards-ui'
import { Dialog } from './Dialog'
import { findOrPlace } from './places'
import { type Work, useOpenQuote, useWork } from './use-work'

type NewCard = Extract<CardsDialog, { type: 'new' }>

interface CardsWindowProps {
  dialog: Extract<CardsDialog, { type: 'card' }> | NewCard
  onClose: () => void
}

/**
 * The cards of the book: the list on the left, the chosen one on the right.
 * Changes are saved as they are made; a new card, once it is created.
 */
export function CardsWindow({ dialog, onClose }: CardsWindowProps): JSX.Element {
  const t = useT()
  const { projectPath, manifest, canvasId, openCanvas } = useProject()
  const work = useWork()
  const assistant = useAssistant()
  const tree = useMemo(() => manifest?.tree ?? [], [manifest])
  const [draft, setDraft] = useState<StoryCard | null>(() => (dialog.type === 'new' ? emptyCard(dialog) : null))
  // Asked for another new card while the window is open.
  const [draftOf, setDraftOf] = useState(dialog)
  if (draftOf !== dialog) {
    setDraftOf(dialog)
    setDraft(dialog.type === 'new' ? emptyCard(dialog) : null)
  }
  const [confirm, setConfirm] = useState(false)
  /** A new card is being left: asked before it is lost. */
  const [leaving, setLeaving] = useState(false)
  const written = draft && dialog.type === 'new' && (draft.name.trim() !== (dialog.name ?? '').trim() || Object.values(draft.fields).some((v) => v.trim()) || draft.image || draft.aliases.length > 0)
  const close = (): void => (written ? setLeaving(true) : onClose())
  // The window is closed with the card half made: it is kept as it is.
  const unmade = useRef<StoryCard | null>(null)
  unmade.current = written ? draft : null
  useEffect(() => registerKeeper(() => unmade.current && putCard(unmade.current)), [])
  const [error, setError] = useState<string | null>(null)

  const ordered = useMemo(() => inOrder(work), [work])
  // A card of another book, opened from its canvas, is shown all the same.
  const chosen = dialog.type === 'card' ? (work.all.cards.find((c) => c.id === dialog.id) ?? ordered[0]) : undefined
  const card = draft ?? chosen
  const places = usePlaces(draft ? null : (chosen?.id ?? null))
  const here = places.some((p) => p.canvasId === canvasId)

  const show = (id: string | null): void => openCardsDialog({ type: 'card', id })
  const change = (c: StoryCard): void => {
    putCard(c)
    // The first card is shown until one is chosen, and it may now be another.
    if (dialog.type !== 'card' || dialog.id !== c.id) show(c.id)
  }
  const startNew = (): void => openCardsDialog({ type: 'new', kind: 'character', workId: work.id, inList: true })
  const create = (): void => {
    if (!draft?.name.trim() || dialog.type !== 'new') return
    const made = { ...draft, name: draft.name.trim() }
    putCard(made)
    if (dialog.onCreated) {
      onClose()
      dialog.onCreated(made)
    } else show(made.id)
  }
  const toCanvas = (): void => {
    if (!projectPath || !chosen) return
    void findOrPlace(projectPath, tree, { type: 'card', cardId: chosen.id }, work.id, canvasId)
      .then((at) => {
        if (!at) return
        onClose()
        openCanvas(at.canvasId, at.itemId)
      })
      .catch((err: unknown) => setError(ipcErrorText(err)))
  }

  return (
    <>
      <Dialog
        title={t('canvas.cards')}
        wide
        blocked={confirm || leaving}
        onClose={close}
        footer={
          draft ? (
            <>
              <div className="export__status" />
              <button type="button" className="btn" onClick={() => (dialog.type === 'new' && dialog.inList ? show(null) : onClose())}>
                {t('common.cancel')}
              </button>
              <button type="button" className="btn btn--primary" disabled={!draft.name.trim()} onClick={create}>
                {t('card.create')}
              </button>
            </>
          ) : (
            <>
              <div className="export__status">
                {error ? (
                  <span className="export__error">{error}</span>
                ) : (
                  chosen && (
                    <button type="button" className="btn card-form__delete" onClick={() => setConfirm(true)}>
                      {t('card.delete')}
                    </button>
                  )
                )}
              </div>
              {chosen && (canvasId !== null || places.length > 0) && (
                <button type="button" className="btn" onClick={toCanvas}>
                  {t(canvasId !== null && !here ? 'cards.place' : 'cards.toCanvas')}
                </button>
              )}
              <button type="button" className="btn btn--primary" onClick={onClose}>
                {t('settings.done')}
              </button>
            </>
          )
        }
      >
        <CardList
          work={work}
          cards={ordered}
          chosen={draft ? null : (chosen?.id ?? null)}
          onChoose={show}
          onNew={startNew}
          onCollect={() => openCardsDialog({ type: 'collect', task: 'cards', canvasId })}
        />
        <div className="export__col export__col--main cards-win__main">
          {card ? (
            <CardForm key={card.id} card={card} places={places} onChange={draft ? setDraft : change} onSubmit={draft ? create : undefined} />
          ) : (
            <div className="export__empty">{t(assistant ? 'cards.empty' : 'cards.emptyPlain')}</div>
          )}
        </div>
      </Dialog>
      {leaving && (
        <ConfirmDialog
          title={t('card.unsaved')}
          message={t('card.unsavedMessage')}
          cancelLabel={t('card.keepEditing')}
          confirmLabel={t('card.discard')}
          danger
          onCancel={() => setLeaving(false)}
          onConfirm={onClose}
        />
      )}
      {confirm && chosen && (
        <ConfirmDialog
          title={t('card.delete')}
          message={t('card.deleteConfirm', { name: chosen.name || t('card.unnamed') })}
          confirmLabel={t('common.delete')}
          danger
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            const at = ordered.findIndex((c) => c.id === chosen.id)
            setConfirm(false)
            show((ordered[at + 1] ?? ordered[at - 1])?.id ?? null)
            removeCard(chosen.id)
          }}
        />
      )}
    </>
  )
}

const emptyCard = (dialog: NewCard): StoryCard => ({
  id: crypto.randomUUID(),
  kind: dialog.kind,
  name: dialog.name ?? '',
  aliases: [],
  workId: dialog.workId,
  image: null,
  fields: {},
  sources: []
})

/** By kind, then by name: the order of the list. */
const inOrder = (work: Work): StoryCard[] =>
  CARD_KINDS.flatMap((k) => work.cards.filter((c) => c.kind === k).sort((a, b) => a.name.localeCompare(b.name)))

/** Where a card is on the canvases of the project. */
function usePlaces(cardId: string | null): CanvasPlace[] {
  const { projectPath, manifest } = useProject()
  const [found, setFound] = useState<{ cardId: string; places: CanvasPlace[] } | null>(null)
  useEffect(() => {
    if (!cardId || !projectPath) return
    let cancelled = false
    void flushAll()
      .then(() => window.api.canvas.find(projectPath, cardId))
      .then((places) => !cancelled && setFound({ cardId, places }))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [projectPath, cardId])
  return useMemo(
    () => (found && found.cardId === cardId ? found.places.filter((p) => findNode(manifest?.tree ?? [], p.canvasId)) : []),
    [found, cardId, manifest]
  )
}

// --- The list ---

interface CardListProps {
  work: Work
  cards: StoryCard[]
  chosen: string | null
  onChoose: (id: string) => void
  onNew: () => void
  onCollect: () => void
}

function CardList({ work, cards, chosen, onChoose, onNew, onCollect }: CardListProps): JSX.Element {
  const t = useT()
  const { projectPath } = useProject()
  const assistant = useAssistant()
  const [query, setQuery] = useState('')
  const q = foldText(query.trim())
  const shown = q ? cards.filter((c) => foldText([c.name, ...c.aliases].join(' ')).includes(q)) : cards
  return (
    <div className="export__col export__col--side cards-win__side">
      <input
        className="card-form__input"
        value={query}
        placeholder={t('canvas.findCard')}
        aria-label={t('canvas.findCard')}
        spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="export__card cast__list">
        {CARD_KINDS.map((k) => {
          const own = shown.filter((c) => c.kind === k)
          if (own.length === 0) return null
          return (
            <section key={k}>
              <h3 className="cast__heading">{t(`cards.kind.${k}`)}</h3>
              {own.map((c) => {
                const about = (c.fields.role ?? c.fields.description ?? '').split('\n')[0]
                const color = work.all.kinds[k].color
                return (
                  <button key={c.id} type="button" className={`cast__row${c.id === chosen ? ' is-active' : ''}`} aria-pressed={c.id === chosen} onClick={() => onChoose(c.id)}>
                    {c.image && projectPath ? (
                      <img className="cast__face" src={imageUrl(projectPath, c.image) ?? undefined} alt="" draggable={false} />
                    ) : (
                      <span className="cast__face" style={{ color: inkColor(color), background: tint(color, 16) }}>
                        <Icon name={KIND_ICONS[k]} size={15} />
                      </span>
                    )}
                    <span className="cast__text">
                      <span className="cast__name">{c.name || t('card.unnamed')}</span>
                      {about && <span className="cast__about">{about}</span>}
                    </span>
                  </button>
                )
              })}
            </section>
          )
        })}
        {cards.length > 0 && shown.length === 0 && <div className="cast__empty">{t('canvas.nothingFound')}</div>}
      </div>
      <div className="cards-win__acts">
        <button type="button" className="btn" onClick={onNew}>
          {t('card.new')}
        </button>
        {assistant && (
          <button type="button" className="btn" onClick={onCollect}>
            {t('cards.collect')}
          </button>
        )}
      </div>
    </div>
  )
}

// --- One card ---

interface CardFormProps {
  card: StoryCard
  places: CanvasPlace[]
  onChange: (card: StoryCard) => void
  /** Enter in the name: a new card is made with it. */
  onSubmit?: () => void
}

function CardForm({ card, places, onChange, onSubmit }: CardFormProps): JSX.Element {
  const t = useT()
  const { projectPath, manifest, openCanvas } = useProject()
  const { kinds } = useCards()
  const [error, setError] = useState<string | null>(null)
  // As typed: "Ann, " must not lose its comma while the next name is on the way.
  const [aliases, setAliases] = useState(card.aliases.join(', '))
  const tree = useMemo(() => manifest?.tree ?? [], [manifest])
  const { color, fields } = kinds[card.kind]
  const patch = (p: Partial<StoryCard>): void => onChange({ ...card, ...p })
  const canvases = [...new Map(places.map((p) => [p.canvasId, p])).values()]

  // The work that holds the card's folder now (it may have been moved).
  const work = card.workId === null ? null : card.workId === '' ? '' : findNode(tree, card.workId) ? workOf(tree, card.workId) : null

  const pickPicture = (): void => {
    if (!projectPath) return
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/png,image/jpeg,image/gif,image/webp,image/bmp,image/svg+xml'
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      if (!file) return
      setError(null)
      preparePicture(file)
        .then((data) => window.api.project.saveImage(projectPath, data))
        .then((saved) => setPicture(saved.src))
        .catch((err: unknown) => setError(t('editor.imageFailed', { error: ipcErrorText(err) })))
    })
    input.click()
  }
  // The file is written after a while: the card may have been edited since.
  const [picture, setPicture] = useState<string | null>(null)
  useEffect(() => {
    if (picture === null) return
    setPicture(null)
    onChange({ ...card, image: picture })
  }, [picture, card, onChange])

  const src = card.image && projectPath ? imageUrl(projectPath, card.image) : null
  return (
    <>
      <div className="card-form__top">
        <div className="card-form__portrait">
          <button
            type="button"
            className="card-form__picture"
            onClick={pickPicture}
            title={t(src ? 'card.changePicture' : 'card.addPicture')}
            aria-label={t('card.picture')}
            style={src ? undefined : { color: inkColor(color), background: tint(color, 12) }}
          >
            {src ? <img src={src} alt="" draggable={false} /> : <Icon name={KIND_ICONS[card.kind]} size={40} stroke={1.4} />}
          </button>
          {src && (
            <button type="button" className="card-form__unpicture" title={t('card.removePicture')} aria-label={t('card.removePicture')} onClick={() => patch({ image: null })}>
              <Icon name="x" size={12} />
            </button>
          )}
        </div>
        <div className="card-form__names">
          <label className="assist__field">
            <span>{t('card.name')}</span>
            <input
              className="card-form__name"
              value={card.name}
              maxLength={MAX_NAME_CHARS}
              autoFocus
              onChange={(e) => patch({ name: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) onSubmit?.()
              }}
            />
          </label>
          <label className="assist__field">
            <span>{t('card.aliases')}</span>
            <input
              className="card-form__input"
              value={aliases}
              placeholder={t('card.aliasesHint')}
              onChange={(e) => {
                setAliases(e.target.value)
                patch({ aliases: [...new Set(e.target.value.split(/[,，、]/).map((a) => a.trim()).filter(Boolean))] })
              }}
            />
          </label>
        </div>
      </div>
      {error && <p className="assist__error">{error}</p>}

      {fields.map((f) => (
        <div key={f.id} className="assist__field">
          <label className="assist__field">
            <span>{fieldLabel(t, f)}</span>
            <textarea
              className="assist__text card-form__text"
              maxLength={MAX_FIELD_CHARS}
              value={card.fields[f.id] ?? ''}
              onChange={(e) => patch({ fields: { ...card.fields, [f.id]: e.target.value } })}
            />
          </label>
          <Quotes
            list={card.sources.filter((s) => s.field === f.id)}
            onDrop={(s) => patch({ sources: card.sources.filter((x) => x !== s) })}
          />
        </div>
      ))}

      <div className="export__card">
        <label className="export__row">
          <span>{t('card.kind')}</span>
          <select className="export__control" value={card.kind} onChange={(e) => patch({ kind: e.target.value as CardKind })}>
            {CARD_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`card.kind.${k}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="export__row" title={t('card.workHint')}>
          <span>{t('card.work')}</span>
          <select className="export__control" value={work === null ? '*' : work} onChange={(e) => patch({ workId: e.target.value === '*' ? null : e.target.value })}>
            <option value="*">{t('card.workAll')}</option>
            {tree
              .filter((n) => n.type === 'folder')
              .map((n) => (
                <option key={n.id} value={n.id}>
                  {n.title}
                </option>
              ))}
            <option value="">{t('card.workLoose')}</option>
          </select>
        </label>
        {canvases.length > 0 && (
          <div className="export__row">
            <span>{t('card.onCanvases')}</span>
            <span className="card-form__canvases">
              {canvases.map((p) => (
                <button
                  key={p.canvasId}
                  type="button"
                  className="settings__minor-btn"
                  onClick={() => {
                    openCardsDialog(null)
                    openCanvas(p.canvasId, p.itemId)
                  }}
                >
                  {findNodeTitle(tree, p.canvasId)}
                </button>
              ))}
            </span>
          </div>
        )}
      </div>
    </>
  )
}

interface QuotesProps<T> {
  list: T[]
  onDrop?: (quote: T) => void
}

/** The words of the book behind a field: a number, and the quotes on demand. */
export function Quotes<T extends { docId: string; quote: string }>({ list, onDrop }: QuotesProps<T>): ReactNode {
  const t = useT()
  const { manifest } = useProject()
  const openQuote = useOpenQuote()
  const [open, setOpen] = useState(false)
  if (list.length === 0) return null
  return (
    <div className="quotes">
      <button type="button" className="quotes__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="chevronDown" size={11} />
        {t('card.quotes', { n: list.length })}
      </button>
      {open &&
        list.map((s) => {
          const title = manifest ? findNodeTitle(manifest.tree, s.docId) : null
          return (
            <span key={`${s.docId} ${s.quote}`} className="quote">
              <button
                type="button"
                className="quote__text"
                disabled={title === null}
                title={title === null ? t('card.sourceGone') : t('card.openSource', { title })}
                onClick={() => openQuote(s.docId, s.quote)}
              >
                <q>{s.quote}</q>{title !== null && <span className="fact__chapter">{title}</span>}
              </button>
              {onDrop && (
                <button type="button" className="quote__drop" title={t('card.dropSource')} aria-label={t('card.dropSource')} onClick={() => onDrop(s)}>
                  <Icon name="x" size={11} />
                </button>
              )}
            </span>
          )
        })}
    </div>
  )
}
