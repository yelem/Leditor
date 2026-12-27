import { useEffect, useMemo, useState } from 'react'
import { type CardKind, type StoryCard, CARD_KINDS } from '@shared/card-types'
import type { CanvasItem, LinkItem } from '@shared/canvas-types'
import { pickedDocumentIds } from '@shared/context-selection'
import { arrangeByLinks, joinLabels } from '@shared/canvas-layout'
import { type FoundCard, type Statement, minutesLeft, withFacts } from '@shared/story-extract'
import { updateCards, useProject, useSettings, useUi } from '@renderer/store'
import { documentsWithPath, findNode, findNodeTitle } from '@renderer/lib/tree'
import { ipcErrorText } from '@renderer/lib/ipc-error'
import { useT } from '@renderer/lib/i18n'
import { Icon } from '@renderer/components/common/Icon'
import { ChapterTree } from '@renderer/components/ChatPanel/ChapterTree'
import { addToCanvas, changeCanvas, showWhole } from '@renderer/components/Canvas/canvas-store'
import { KIND_ICONS } from './card-labels'
import { COLLECT_TASKS, type CollectTask } from './cards-ui'
import { Quotes } from './CardsWindow'
import { type CollectRun, changeRun, dropRun, isPicked, isTaken, joinFound, splitFound, startRun, stopRun, useCollectRun } from './collect-store'
import { Dialog } from './Dialog'
import { placeBelow } from './places'
import { useFieldNames, useOpenQuote, useWork } from './use-work'

/** About as much text goes into one request (see portions()). */
const REQUEST_CHARS = 30000

interface CollectDialogProps {
  /** What was asked for; else what was done last, or the first. */
  initial?: CollectTask
  /** Where new cards and arrows go; null — no canvas is open. */
  canvasId: string | null
  onClose: () => void
}

/** The assistant reads chapters; what it found is looked through before it is kept. */
export function CollectDialog({ initial, canvasId, onClose }: CollectDialogProps): JSX.Element {
  const t = useT()
  const { projectPath, manifest, activeDocId } = useProject()
  const { settings } = useSettings()
  const { openDialog } = useUi()
  const work = useWork()
  const fields = useFieldNames()
  const current = useCollectRun()
  // What an earlier run found is shown again, and one that is going on always.
  const own = current && current.path === projectPath && current.workId === work.id ? current : null
  const run = own && (own.state === 'running' || !initial || own.task === initial) ? own : null
  const [chosenTask, setTask] = useState<CollectTask>(run?.task ?? initial ?? 'cards')
  const task = run?.task ?? chosenTask
  const tree = useMemo(() => manifest?.tree ?? [], [manifest])
  const docs = useMemo(() => documentsWithPath(tree), [tree])
  const hasModel = settings.ai.profiles.some((p) => p.id === settings.ai.activeProfileId)

  const [nodeIds, setNodeIds] = useState<string[]>(() =>
    work.id ? [work.id] : tree.filter((n) => n.type === 'document').map((n) => n.id)
  )
  const [kinds, setKinds] = useState<CardKind[]>(['character'])
  const [toCanvas, setToCanvas] = useState(true)
  const [arrange, setArrange] = useState(true)
  const picked = useMemo(() => {
    const ids = new Set(pickedDocumentIds(tree, new Set(nodeIds)))
    return docs.filter((d) => ids.has(d.id))
  }, [tree, docs, nodeIds])

  // How much there is to read: every request costs time or money.
  const [chars, setChars] = useState<Record<string, number>>({})
  useEffect(() => {
    if (!projectPath) return
    let cancelled = false
    window.api.project
      .statsReport(projectPath)
      .then((r) => !cancelled && setChars(Object.fromEntries(Object.entries(r.perDoc).map(([id, s]) => [id, s.chars]))))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [projectPath])
  const total = picked.reduce((n, d) => n + (chars[d.id] ?? 0), 0)
  const requests = Math.max(1, Math.ceil(total / REQUEST_CHARS)) + (task === 'relations' ? 1 : 2)
  const fewCards = task === 'relations' && work.cards.length < 2

  const start = (): void => {
    if (!projectPath) return
    void startRun({
      path: projectPath,
      workId: work.id,
      task,
      chapters: picked,
      kinds: task === 'contradictions' ? [...CARD_KINDS] : kinds,
      cards: work.cards,
      settings: work.all.kinds,
      fields,
      titleOf: (id) => findNodeTitle(tree, id) ?? ''
    })
  }

  // --- Keeping what was found ---

  const takenCards = run ? run.cards.filter((c) => isTaken(run, c)) : []
  const takenRelations = run ? run.relations.filter((r) => isPicked(run, r)) : []

  const keepCards = async (r: CollectRun): Promise<void> => {
    const made: StoryCard[] = []
    const madeOf = new Map<string, string>()
    updateCards((d) => {
      let cards = d.cards
      for (const found of takenCards) {
        const facts = found.facts.filter((f) => isPicked(r, f) && f.text.trim())
        const old = found.existing ? cards.find((c) => c.id === found.existing) : undefined
        if (old) {
          const next = withFacts(old, facts, found.aliases)
          cards = cards.map((c) => (c.id === old.id ? next : c))
          continue
        }
        const card = withFacts(
          { id: crypto.randomUUID(), kind: found.kind, name: found.name.trim(), aliases: [], workId: r.workId, image: null, fields: {}, sources: [] },
          facts,
          found.aliases
        )
        made.push(card)
        madeOf.set(found.id, card.id)
        cards = [...cards, card]
      }
      return { ...d, cards }
    })
    // Pressed again (the canvas could not be written): the same cards, not new.
    changeRun({ cards: r.cards.map((c) => ({ ...c, existing: madeOf.get(c.id) ?? c.existing })) })
    if (canvasId && toCanvas && made.length > 0) {
      await addToCanvas(r.path, canvasId, (items) => placeBelow(items, made.map((c) => ({ type: 'card', cardId: c.id }))))
    }
  }

  const keepRelations = async (r: CollectRun): Promise<void> => {
    if (!canvasId) return
    await changeCanvas(r.path, canvasId, (before) => {
      let items = before
      const at = new Map<string, string>()
      for (const i of items) if (i.type === 'card' && !at.has(i.cardId)) at.set(i.cardId, i.id)
      const absent = [...new Set(takenRelations.flatMap((x) => [x.from, x.to]))].filter((id) => !at.has(id))
      const placed = placeBelow(items, absent.map((cardId) => ({ type: 'card', cardId })))
      placed.forEach((i, n) => at.set(absent[n], i.id))
      const links = takenRelations.flatMap((x): CanvasItem[] => {
        const from = at.get(x.from) ?? ''
        const to = at.get(x.to) ?? ''
        // One arrow for a direction: a new word is added to the one there is.
        const there = items.find(
          (i): i is LinkItem => i.type === 'link' && 'item' in i.from && 'item' in i.to && i.from.item === from && i.to.item === to
        )
        if (there) {
          items = items.map((i) => (i === there ? { ...there, label: joinLabels([there.label, x.label]).slice(0, 300) } : i))
          return []
        }
        const link: LinkItem = {
          id: crypto.randomUUID(),
          type: 'link',
          x: 0,
          y: 0,
          w: 0,
          h: 0,
          from: { item: from },
          to: { item: to },
          label: x.label,
          color: 'gray',
          size: 2,
          dash: false,
          arrows: x.mutual ? 'both' : 'end',
          curve: 'straight'
        }
        return [link]
      })
      const next = [...items, ...placed, ...links]
      return arrange ? arrangeByLinks(next) : next
    })
    if (arrange) showWhole(canvasId)
  }

  const [keepError, setKeepError] = useState<string | null>(null)
  const keep = async (): Promise<void> => {
    if (!run) return
    try {
      await (task === 'cards' ? keepCards(run) : keepRelations(run))
      dropRun()
      onClose()
    } catch (err) {
      setKeepError(ipcErrorText(err))
    }
  }

  // --- View ---

  if (!run) {
    return (
      <Dialog
        title={t('collect.title')}
        onClose={onClose}
        footer={
          <>
            <div className="export__status">
              <span className="assist__total">
                {picked.length === 0
                  ? t('collect.noChapters')
                  : t('collect.size', { n: picked.length, chars: total.toLocaleString(), requests })}
              </span>
            </div>
            {hasModel ? (
              <button type="button" className="btn btn--primary" disabled={picked.length === 0 || (task === 'cards' && kinds.length === 0) || fewCards} onClick={start}>
                {t('collect.start')}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => {
                  onClose()
                  openDialog('settings-ai')
                }}
              >
                {t('chat.configureAi')}
              </button>
            )}
          </>
        }
      >
        <div className="export__col export__col--side collect__setup">
          <section>
            <h3 className="export__heading">{t('collect.what')}</h3>
            <div className="export__card" role="radiogroup" aria-label={t('collect.what')}>
              {COLLECT_TASKS.map((k) => (
                <div key={k}>
                  <label className="export__radio assist__mode">
                    <input type="radio" name="collect-task" checked={task === k} onChange={() => setTask(k)} />
                    <span className="assist__mode-text">
                      <span>{t(`collect.${k}`)}</span>
                      <span className="assist__mode-hint">{t(`collect.${k}About`)}</span>
                    </span>
                  </label>
                  {/* Of whom: a question of this task alone, asked inside it. */}
                  {k === 'cards' && task === k && (
                    <div className="collect__kinds" role="group" aria-label={t('collect.kinds')}>
                      {CARD_KINDS.map((kind) => (
                        <label key={kind} className="collect__kind">
                          <input
                            type="checkbox"
                            checked={kinds.includes(kind)}
                            onChange={(e) => setKinds(CARD_KINDS.filter((x) => (x === kind ? e.target.checked : kinds.includes(x))))}
                          />
                          <span>{t(`collect.kind.${kind}`)}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
            {fewCards && <p className="assist__error">{t('collect.fewCards')}</p>}
          </section>
          {task === 'cards' && canvasId && (
            <div className="export__card">
              <label className="export__row export__row--switch">
                <span>{t('collect.toCanvas')}</span>
                <input type="checkbox" role="switch" className="switch" checked={toCanvas} onChange={(e) => setToCanvas(e.target.checked)} />
              </label>
            </div>
          )}
          {task === 'relations' && canvasId && (
            <div className="export__card">
              <label className="export__row export__row--switch" title={t('collect.arrangeHint')}>
                <span>{t('collect.arrange')}</span>
                <input type="checkbox" role="switch" className="switch" checked={arrange} onChange={(e) => setArrange(e.target.checked)} />
              </label>
            </div>
          )}
        </div>
        <div className="export__col export__col--main collect__chapters">
          <div className="assist__head">
            <h3 className="export__heading">{t('collect.chapters')}</h3>
            {nodeIds.length > 0 && (
              <button type="button" className="settings__minor-btn" onClick={() => setNodeIds([])}>
                {t('ctx.clear')}
              </button>
            )}
          </div>
          <div className="export__card assist__tree">
            <ChapterTree tree={tree} activeDocId={activeDocId} nodeIds={nodeIds} onChange={setNodeIds} />
          </div>
        </div>
      </Dialog>
    )
  }

  const running = run.state === 'running'
  // While chapters are read there are only notes: they are written up at the end.
  const reading = running && run.phase === 'reading'
  const main = run.cards.filter((c) => !c.minor)
  const minor = run.cards.filter((c) => c.minor)
  const found = run.cards.length + run.relations.length + run.contradictions.length
  const taken = task === 'cards' ? takenCards.length : takenRelations.length
  return (
    <Dialog
      title={t(`collect.${task}`)}
      onClose={onClose}
      footer={
        <>
          <div className="export__status">
            {running ? (
              <>
                <div className="export__progress">
                  <div className="export__progress-fill" style={{ width: `${Math.round((run.done / Math.max(1, run.total)) * 100)}%` }} />
                </div>
                <Progress run={run} />
              </>
            ) : (
              <span className={keepError ? 'export__error' : 'export__muted'}>
                {keepError ??
                  [
                    run.skipped > 0 ? t('collect.skipped', { n: run.skipped }) : t(run.stopped ? 'collect.stopped' : 'collect.kept'),
                    ...(run.unproven > 0 && task === 'cards' ? [t('collect.unprovenCount', { n: run.unproven })] : [])
                  ].join(' ')}
              </span>
            )}
          </div>
          <button type="button" className="btn" onClick={running ? stopRun : dropRun}>
            {t(reading && run.cards.length > 0 && task === 'cards' ? 'collect.enough' : running ? 'collect.stop' : 'collect.again')}
          </button>
          {running ? null : task === 'contradictions' || found === 0 ? (
            <button type="button" className="btn btn--primary" onClick={onClose}>
              {t('common.close')}
            </button>
          ) : (
            <button type="button" className="btn btn--primary" disabled={taken === 0} onClick={() => void keep()}>
              {t(task === 'cards' ? 'collect.keepCards' : 'collect.keepRelations', { n: taken })}
            </button>
          )}
        </>
      }
    >
      <div className="export__col export__col--main collect__found">
        {run.state === 'error' && <p className="assist__error">{t('collect.failed', { msg: ipcErrorText(run.error) })}</p>}
        {found === 0 && run.state !== 'error' && (
          <div className="export__empty">{t(running ? 'collect.reading' : task === 'contradictions' ? 'collect.noContradictions' : 'collect.nothing')}</div>
        )}
        {task === 'cards' && running && run.cards.length > 0 && <Met run={run} />}
        {!running && main.map((c) => <FoundCardView key={c.id} run={run} card={c} />)}
        {!running && minor.length > 0 && (
          <>
            <div className="collect__minor">
              <h3 className="export__heading">{t('collect.minor')}</h3>
              <span>{t('collect.minorAbout')}</span>
            </div>
            {minor.map((c) => (
              <FoundCardView key={c.id} run={run} card={c} />
            ))}
          </>
        )}
        {run.relations.length > 0 && (
          <div className="export__card">
            {run.relations.map((r) => (
              <div key={r.id} className="fact">
                <input
                  type="checkbox"
                  className="fact__check"
                  checked={isPicked(run, r)}
                  aria-label={r.label}
                  onChange={(e) => changeRun({ picked: { ...run.picked, [r.id]: e.target.checked } })}
                />
                <div className="fact__body">
                  <div className="fact__relation">
                    <b>{nameOf(work.cards, r.from)}</b>
                    {r.mutual && <Icon name="arrowLeft" size={13} className="fact__arrow is-back" />}
                    <Icon name="arrowLeft" size={13} className="fact__arrow" />
                    <b>{nameOf(work.cards, r.to)}</b>
                    <input
                      className="fact__text"
                      value={r.label}
                      maxLength={300}
                      aria-label={t('collect.label')}
                      onChange={(e) => changeRun({ relations: run.relations.map((x) => (x.id === r.id ? { ...x, label: e.target.value } : x)) })}
                    />
                  </div>
                  <Quote source={r.source} />
                </div>
              </div>
            ))}
          </div>
        )}
        {run.contradictions.map((c) => (
          <section key={c.id} className="export__card clash">
            <div className="clash__head">
              <b>{c.name}</b>
              <span>{c.why}</span>
            </div>
            <StatementView s={c.a} />
            <StatementView s={c.b} />
          </section>
        ))}
      </div>
    </Dialog>
  )
}

const nameOf = (cards: StoryCard[], id: string): string => cards.find((c) => c.id === id)?.name ?? ''

function StatementView({ s }: { s: Statement }): JSX.Element {
  const t = useT()
  return (
    <div className="clash__side">
      <span>
        {s.field}: {s.text}
      </span>
      {s.source ? <Quote source={s.source} /> : <span className="fact__unproven">{t('collect.fromCard')}</span>}
    </div>
  )
}

/** The words that prove a statement, with the way to them; or that there are none. */
function Quote({ source }: { source: { docId: string; quote: string } | null }): JSX.Element {
  const t = useT()
  const { manifest } = useProject()
  const openQuote = useOpenQuote()
  if (!source) return <span className="fact__unproven">{t('collect.unproven')}</span>
  const node = manifest ? findNode(manifest.tree, source.docId) : null
  return (
    <button
      type="button"
      className="quote__text fact__quote"
      disabled={!node}
      title={node ? t('card.openSource', { title: node.title }) : t('card.sourceGone')}
      onClick={() => openQuote(source.docId, source.quote)}
    >
      <q>{source.quote}</q>{node && <span className="fact__chapter">{node.title}</span>}
    </button>
  )
}

function FoundCardView({ run, card }: { run: CollectRun; card: FoundCard }): JSX.Element {
  const t = useT()
  const fields = useFieldNames()
  const change = (patch: Partial<FoundCard>): void =>
    changeRun({ cards: run.cards.map((c) => (c.id === card.id ? { ...c, ...patch } : c)) })
  const { manifest } = useProject()
  const on = isTaken(run, card)
  // Two of the author's own cards are not joined here.
  const others = run.cards.filter((c) => c !== card && c.kind === card.kind && !(c.existing && card.existing && c.existing !== card.existing))
  const parts = card.parts?.map((p) => p.name) ?? []
  const first = card.chapters.length > 0 && manifest ? findNodeTitle(manifest.tree, card.chapters[0]) : null
  return (
    <section className={`export__card found${on ? '' : ' is-off'}`}>
      <div className="found__head">
        <input
          type="checkbox"
          className="fact__check"
          checked={on}
          aria-label={card.name}
          onChange={(e) => changeRun({ picked: { ...run.picked, [card.id]: e.target.checked } })}
        />
        <Icon name={KIND_ICONS[card.kind]} size={15} />
        {card.existing ? (
          <b className="found__name">{card.name}</b>
        ) : (
          <input
            className="fact__text found__name"
            value={card.name}
            maxLength={200}
            aria-label={t('card.name')}
            onChange={(e) => change({ name: e.target.value })}
          />
        )}
        {others.length > 0 && (
          <select className="export__control found__join" value="" aria-label={t('collect.joinWith')} title={t('collect.joinHint')} onChange={(e) => joinFound(card.id, e.target.value)}>
            <option value="" disabled hidden>
              {t('collect.joinWith')}
            </option>
            {others.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
        <span className="found__state">{t(card.existing ? 'collect.addsTo' : 'collect.isNew')}</span>
      </div>
      {(card.aliases.length > 0 || first) && (
        <div className="found__aliases">
          {first && <span>{t('collect.presence', { n: card.chapters.length, first })}</span>}
          {card.aliases.length > 0 && (
            <span>
              {t('card.aliases')}: {card.aliases.join(', ')}
            </span>
          )}
        </div>
      )}
      {parts.length > 0 && (
        <div className="found__joined">
          <span>{t('collect.joined', { names: [...new Set(parts)].join(', ') })}</span>
          <button type="button" className="settings__minor-btn" title={t('collect.splitHint')} onClick={() => splitFound(card.id)}>
            {t('collect.split')}
          </button>
        </div>
      )}
      {card.facts.map((f) => (
        <div key={f.id} className="fact">
          <input
            type="checkbox"
            className="fact__check"
            disabled={!on}
            checked={isPicked(run, f)}
            aria-label={f.text}
            onChange={(e) => changeRun({ picked: { ...run.picked, [f.id]: e.target.checked } })}
          />
          <div className="fact__body">
            <label className="fact__field">
              <span>{fields[card.kind].find((x) => x.id === f.field)?.label}</span>
              <textarea
                className="fact__text"
                value={f.text}
                rows={1}
                maxLength={2000}
                onChange={(e) => change({ facts: card.facts.map((x) => (x.id === f.id ? { ...x, text: e.target.value } : x)) })}
              />
            </label>
            <Quotes list={f.sources} />
          </div>
        </div>
      ))}
    </section>
  )
}

const clock = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** How far it is, what the model does now, and how long is left. */
function Progress({ run }: { run: CollectRun }): JSX.Element {
  const t = useT()
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const state = (['writing', 'thinking', 'waiting'] as const).find((s) => run.active.some((a) => a.state === s)) ?? 'waiting'
  const titles = [...new Set(run.active.flatMap((a) => a.titles))]
  const summing = run.phase === 'writing'
  // While chapters are read. Writing up is a few unlike requests: only steps.
  const minutes = summing ? null : minutesLeft(run, now)
  const what = t(run.task === 'contradictions' ? 'collect.comparing' : run.task === 'relations' ? 'collect.tidying' : 'collect.summing')
  return (
    <span className="collect__progress">
      <span>
        {[
          summing ? (run.total > 1 ? `${what} ${run.done}/${run.total}` : what) : t('collect.progress', { done: run.done, total: run.total }),
          clock(now - run.startedAt),
          minutes !== null ? t('collect.left', { n: minutes }) : t(`collect.${state}`)
        ].join(', ')}
      </span>
      {titles.length > 0 && (
        <span className="collect__now" title={titles.join(', ')}>
          {titles.length === 1 ? t('collect.now', { title: titles[0] }) : t('collect.nowMany', { title: titles[0], n: titles.length - 1 })}
        </span>
      )}
    </span>
  )
}

/** Who was met so far. What is known about them comes at the end. */
function Met({ run }: { run: CollectRun }): JSX.Element {
  const t = useT()
  const cards = [...run.cards].sort((a, b) => b.facts.length - a.facts.length)
  return (
    <>
      <p className="collect__about">{t(run.phase === 'reading' ? 'collect.met' : 'collect.metSumming')}</p>
      <div className="collect__met">
        {cards.map((c) => (
          <span key={c.id} className="collect__name">
            <Icon name={KIND_ICONS[c.kind]} size={13} />
            {c.name}
          </span>
        ))}
      </div>
    </>
  )
}
