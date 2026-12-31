import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { type AiChatMessage, type AiEffort, type ChatActionResult, type ChatMessage, AI_EFFORTS } from '@shared/ai-types'
import { actionsPart, splitReply } from '@shared/chat-actions'
import { pickedDocumentIds } from '@shared/context-selection'
import type { TranslationKey } from '@shared/i18n'
import {
  CHAT_ROLE,
  KEEP_STYLE,
  MAX_CHAPTER_CHARS,
  canvasPart,
  cardsPart,
  currentChapterPart,
  fullChaptersPart,
  instructionsPart,
  summariesPart
} from '@shared/chat-prompt'
import { documentToText } from '@shared/document-text'
import { canvasToText } from '@shared/canvas-text'
import { CARD_KINDS } from '@shared/card-types'
import { useFieldNames, useWork } from '@renderer/components/Cards/use-work'
import { useDocVersion, useProject, useSettings, useUi } from '@renderer/store'
import { documentsWithPath, findNodeTitle } from '@renderer/lib/tree'
import { useT } from '@renderer/lib/i18n'
import { flushAll } from '@renderer/lib/flush-registry'
import { ipcErrorText } from '@renderer/lib/ipc-error'
import './chat-panel.css'
import { Icon } from '@renderer/components/common/Icon'
import { ContextDialog } from './ContextDialog'
import { clearChat, sendMessage, setActionResult, setDraft, stopReply, useChat } from './chat-store'
import { ActionCards } from './ActionCard'
import { useChatContext } from './use-chat-context'
import { Reply } from './Reply'
import { useFollow } from './use-follow'

// Cap on the history that is sent: a long chat must not hit the model's
// context limit. Everything is stored; the model gets the tail within budget.
const MAX_HISTORY_MESSAGES = 30
const MAX_HISTORY_CHARS = 120000

/** Plain text of a chapter as it is on disk. */
async function loadChapterText(projectPath: string, id: string): Promise<string> {
  const doc = await window.api.document.load(projectPath, id)
  return doc ? documentToText(doc, true) : ''
}

/** History tail within the message and character budgets. */
function trimHistory(history: ChatMessage[]): AiChatMessage[] {
  const tail: AiChatMessage[] = []
  let chars = 0
  for (let i = history.length - 1; i >= 0; i--) {
    const { role, content } = history[i]
    chars += content.length
    if (tail.length >= MAX_HISTORY_MESSAGES || (tail.length > 0 && chars > MAX_HISTORY_CHARS)) {
      break
    }
    tail.unshift({ role, content })
  }
  return tail
}

/**
 * One message bubble. Memoized: while a new reply is being written, the other
 * messages do not re-render, which would parse their markup again every frame.
 */
const MessageBubble = memo(function MessageBubble({
  message,
  index,
  path,
  workId,
  streaming,
  status,
  onGrow
}: {
  message: ChatMessage
  /** Its number in the conversation of this work. */
  index: number
  path: string
  workId: string
  streaming: boolean
  /** Shown while there is no reply yet. */
  status: string | null
  onGrow: () => void
}): JSX.Element {
  const { role, content, docId, done } = message
  const reply = useMemo(() => (role === 'assistant' ? splitReply(content, !streaming) : null), [role, content, streaming])
  const onResult = useCallback(
    (action: number, result: ChatActionResult) => setActionResult(path, workId, { index, content }, action, result),
    [path, workId, index, content]
  )
  if (!reply) {
    return (
      <div className={`chat__msg chat__msg--${role}`}>
        <div className="chat__bubble">{content}</div>
      </div>
    )
  }
  return (
    <div className="chat__msg chat__msg--assistant">
      {(streaming || reply.text.trim() || reply.actions.length === 0) && (
        <div className="chat__bubble">
          <Reply content={reply.text} streaming={streaming} busy={reply.writing} status={status} onGrow={onGrow} />
        </div>
      )}
      {!streaming && reply.actions.length > 0 && (
        <ActionCards
          actions={reply.actions}
          path={path}
          workId={workId}
          index={index}
          docId={docId ?? null}
          done={done}
          onResult={onResult}
          onGrow={onGrow}
        />
      )}
    </div>
  )
})

export function ChatPanel(): JSX.Element {
  const t = useT()
  const { projectPath, manifest, activeDocId: lastDocId, canvasId, restoreCount } = useProject()
  // An open canvas takes the chapter's place.
  const activeDocId = canvasId ? null : lastDocId
  const docVersion = useDocVersion()
  const { settings } = useSettings()
  const { openDialog } = useUi()

  const [includeDoc, setIncludeDoc] = useState(true)
  // The conversation, other chapters and instructions belong to the work the
  // open chapter is in (its top-level folder): a project may hold several books.
  const { id: workId, name: workName, cards, all: allCards } = useWork()
  const fieldNames = useFieldNames()
  const chatContext = useChatContext(projectPath, workId, restoreCount)
  const picked = chatContext.work
  const chat = useChat(projectPath, workId)
  const { messages, ready: chatReady, streaming, thinkingSince, draft: input } = chat
  const setInput = (text: string): void => {
    if (projectPath) setDraft(projectPath, workId, text)
  }
  // The dialog with both, and where it starts.
  const [dialog, setDialog] = useState<'chapters' | 'instructions' | null>(null)
  const closeDialog = useCallback(() => setDialog(null), [])
  const [summaries, setSummaries] = useState<Record<string, string>>({})
  // Summary generation: chapters done and in all (null — not running).
  const [genProgress, setGenProgress] = useState<{ done: number; total: number } | null>(null)
  const [genError, setGenError] = useState<string | null>(null)
  const [chapterChars, setChapterChars] = useState(0)
  const [othersChars, setOthersChars] = useState(0)
  const [thinkingSec, setThinkingSec] = useState(0)

  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const activeProfile = settings.ai.profiles.find((p) => p.id === settings.ai.activeProfileId)

  const docTitle = useMemo(
    () => (manifest && activeDocId ? findNodeTitle(manifest.tree, activeDocId) : null),
    [manifest, activeDocId]
  )

  // The picked chapters. The open one is not among them: it has its own toggle.
  const others = useMemo(() => {
    if (!manifest) return []
    const ids = new Set(pickedDocumentIds(manifest.tree, new Set(picked.nodeIds)))
    return documentsWithPath(manifest.tree).filter((d) => ids.has(d.id) && d.id !== activeDocId)
  }, [manifest, picked.nodeIds, activeDocId])

  // Load the summaries cache when a project opens.
  useEffect(() => {
    setDialog(null)
    setGenError(null)
    if (!projectPath) {
      setSummaries({})
      return
    }
    let cancelled = false
    window.api.workspace.loadSummaries(projectPath).then((s) => {
      if (!cancelled) setSummaries(s)
    })
    return () => {
      cancelled = true
    }
  }, [projectPath])

  // The open chapter's part of the context.
  const buildChapterPart = useCallback(async (): Promise<string> => {
    if (projectPath && includeDoc && canvasId && manifest) {
      const names = new Map(allCards.cards.map((c) => [c.id, c.name]))
      const items = await window.api.canvas.load(projectPath, canvasId)
      const text = canvasToText(items, (id) => names.get(id) ?? findNodeTitle(manifest.tree, id))
      return canvasPart(findNodeTitle(manifest.tree, canvasId) ?? 'untitled', text)
    }
    if (!projectPath || !includeDoc || !activeDocId) return ''
    const text = await loadChapterText(projectPath, activeDocId)
    return currentChapterPart(docTitle ?? 'untitled', text)
  }, [projectPath, activeDocId, canvasId, manifest, allCards.cards, docTitle, includeDoc])

  // The picked chapters' part, in tree order, with the folders they are in.
  const buildOthersPart = useCallback(async (): Promise<string> => {
    if (!projectPath || others.length === 0) return ''
    if (picked.mode === 'summary') {
      return summariesPart(others.map((d) => ({ ...d, summary: summaries[d.id] })))
    }
    const texts = await Promise.all(others.map((d) => loadChapterText(projectPath, d.id)))
    return fullChaptersPart(others.map((d, i) => ({ ...d, text: texts[i] })))
  }, [projectPath, others, picked.mode, summaries])

  // The base role is always sent, with the user's own instructions; book context
  // only when selected. The open chapter goes last, next to the conversation.
  const actionsText = useMemo(
    () => actionsPart({ chapter: activeDocId ? docTitle ?? '' : null, hasText: includeDoc, fields: fieldNames }),
    [activeDocId, docTitle, includeDoc, fieldNames]
  )
  const rolePart = [
    CHAT_ROLE,
    actionsText,
    instructionsPart(chatContext.instructions, picked.instructions, workName),
    KEEP_STYLE
  ]
    .filter(Boolean)
    .join('\n\n')
  const cardsText = useMemo(() => {
    if (!picked.cards) return ''
    return cardsPart(
      [...cards]
        .sort((a, b) => CARD_KINDS.indexOf(a.kind) - CARD_KINDS.indexOf(b.kind))
        .map((c) => ({
          kind: c.kind,
          name: c.name,
          aliases: c.aliases,
          fields: fieldNames[c.kind].map((f) => ({ label: f.label, text: c.fields[f.id] ?? '' })).filter((f) => f.text.trim())
        }))
    )
  }, [picked.cards, cards, fieldNames])
  const buildContext = async (): Promise<string> =>
    [rolePart, cardsText, await buildOthersPart(), await buildChapterPart()].filter(Boolean).join('\n\n')

  // Estimate the context size (for the what-the-model-sees indicator). Counted
  // in two parts, so an autosave does not re-read every picked chapter.
  useEffect(() => {
    let cancelled = false
    buildChapterPart()
      .then((s) => !cancelled && setChapterChars(s.length))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
    // docVersion — recompute after a chapter autosave.
  }, [buildChapterPart, docVersion])
  useEffect(() => {
    let cancelled = false
    buildOthersPart()
      .then((s) => !cancelled && setOthersChars(s.length))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [buildOthersPart])
  const ctxChars = projectPath ? rolePart.length + cardsText.length + chapterChars + othersChars : 0

  // Tick the deliberation counter once a second while it runs.
  useEffect(() => {
    if (thinkingSince == null) {
      setThinkingSec(0)
      return
    }
    const tick = (): void => setThinkingSec(Math.round((Date.now() - thinkingSince) / 1000))
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [thinkingSince])

  // A conversation opens at its end; a message sent brings the end into view.
  const { follow, toEnd } = useFollow(listRef)
  const conversation = `${projectPath}\n${workId}`
  const seen = useRef({ conversation: '', count: 0 })
  useLayoutEffect(() => {
    const { conversation: was, count } = seen.current
    seen.current = { conversation, count: messages.length }
    if (was !== conversation || count !== messages.length) toEnd(was !== conversation || count === 0)
  }, [conversation, messages.length, toEnd])

  const send = (): void => {
    const text = input.trim()
    if (!text || streaming || !chatReady || !projectPath) return
    setInput('')
    void sendMessage(
      projectPath,
      workId,
      text,
      async (history) => {
        // The chapter is read from disk: let the latest edits reach it first.
        await flushAll()
        return [{ role: 'system', content: await buildContext() }, ...trimHistory(history)]
      },
      (err) => t('chat.error', { msg: typeof err === 'string' ? err : ipcErrorText(err) }),
      activeDocId
    )
  }

  // Summary generation in progress: its current request, and whether to stop.
  const genRef = useRef<{ requestId: string | null; stopped: boolean } | null>(null)

  const stopSummaries = useCallback((): void => {
    const run = genRef.current
    if (!run) return
    run.stopped = true
    if (run.requestId) void window.api.ai.abort(run.requestId)
  }, [])

  // The run belongs to the project it was started in.
  useEffect(() => stopSummaries, [projectPath, stopSummaries])

  /** Summarize the picked chapters: the missing ones, or all again if none is. */
  const generateSummaries = async (): Promise<void> => {
    if (!projectPath || genRef.current) return
    const missing = others.filter((d) => !(d.id in summaries))
    const queue = missing.length > 0 ? missing : others
    const run: { requestId: string | null; stopped: boolean } = { requestId: null, stopped: false }
    genRef.current = run
    setGenError(null)
    setGenProgress({ done: 0, total: queue.length })
    const next = { ...summaries }
    try {
      await flushAll()
      for (const [i, d] of queue.entries()) {
        const text = (await loadChapterText(projectPath, d.id)).slice(0, MAX_CHAPTER_CHARS)
        if (run.stopped) break
        if (text.trim().length < 20) {
          // Nothing to summarize: the text itself, possibly empty, will do.
          next[d.id] = text.trim()
        } else {
          run.requestId = crypto.randomUUID()
          next[d.id] = (
            await window.api.ai.improve(
              run.requestId,
              text,
              'Write a very short summary of this fragment in 1–2 sentences, in the language of the fragment.'
            )
          ).trim()
          if (run.stopped) break
        }
        setSummaries({ ...next })
        await window.api.workspace.saveSummaries(projectPath, next)
        setGenProgress({ done: i + 1, total: queue.length })
      }
    } catch (err) {
      // An aborted request rejects as well: that is not an error.
      if (!run.stopped) setGenError(ipcErrorText(err))
    } finally {
      genRef.current = null
      setGenProgress(null)
    }
  }

  // The input grows with its text, up to a limit, then scrolls.
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`
  }, [input])

  const hasInstructions = !!(chatContext.instructions.trim() || picked.instructions.trim())

  return (
    <div className="chat">
      {/* Context controls: what the model sees. */}
      <div className="chat__context">
        <div className="chat__context-head">
          <span className="chat__context-title" title={workName ? t('chat.workTitle') : undefined}>
            {workName ? t('chat.work', { name: workName }) : t('chat.contextTitle')}
          </span>
          <span className="chat__ctx-size" title={t('chat.ctxSizeTitle')}>
            {t('chat.ctxChars', { n: ctxChars.toLocaleString() })}
          </span>
          <button
            type="button"
            className={`chat__instr${hasInstructions ? ' is-on' : ''}`}
            onClick={() => setDialog('instructions')}
            disabled={!chatContext.ready}
            title={t('ctx.instructions')}
            aria-label={t('ctx.instructions')}
            aria-haspopup="dialog"
          >
            <Icon name="pencil" size={14} />
          </button>
        </div>
        <div className="chat__context-row">
          <label className={`chat__chip${includeDoc ? ' is-on' : ''}`}>
            <input
              type="checkbox"
              checked={includeDoc}
              onChange={(e) => setIncludeDoc(e.target.checked)}
            />
            {includeDoc && <Icon name="check" size={12} />}
            <span>{t(canvasId ? 'chat.currentCanvas' : 'chat.currentChapter')}</span>
          </label>
          {cards.length > 0 && (
            <label className={`chat__chip${picked.cards ? ' is-on' : ''}`} title={t('chat.cardsTitle')}>
              <input
                type="checkbox"
                checked={picked.cards}
                disabled={!chatContext.ready}
                onChange={(e) => chatContext.changeWork({ cards: e.target.checked })}
              />
              {picked.cards && <Icon name="check" size={12} />}
              <span>{t('chat.cards')}</span>
              <span className="chat__chip-count">{cards.length}</span>
            </label>
          )}
          <button
            type="button"
            className={`chat__chip${others.length > 0 ? ' is-on' : ''}`}
            onClick={() => setDialog('chapters')}
            disabled={!chatContext.ready}
            title={t('ctx.openTitle')}
            aria-haspopup="dialog"
          >
            {others.length > 0 && <Icon name="check" size={12} />}
            <span>{t('chat.otherChapters')}</span>
            {others.length > 0 && <span className="chat__chip-count">{others.length}</span>}
          </button>
          {genProgress && (
            <button type="button" className="chat__gen" onClick={stopSummaries}>
              {t('chat.stopGen', genProgress)}
            </button>
          )}
        </div>
      </div>

      <div className="chat__messages" ref={listRef}>
        {!projectPath ? (
          <div className="chat__empty">{t('chat.openProject')}</div>
        ) : !activeProfile ? (
          <div className="chat__empty">
            <p>{t('chat.noProfile')}</p>
            <button type="button" className="btn chat__setup" onClick={() => openDialog('settings-ai')}>
              {t('chat.configureAi')}
            </button>
          </div>
        ) : !chatReady && messages.length === 0 ? null : messages.length === 0 ? (
          <div className="chat__empty">
            <p>{t(canvasId ? 'chat.emptyHintCanvas' : 'chat.emptyHint')}</p>
            <p>{t(canvasId ? 'chat.canDoCanvas' : 'chat.canDo')}</p>
          </div>
        ) : (
          messages.map((m, i) => (
            <MessageBubble
              key={`${conversation}\n${i}`}
              message={m}
              index={i}
              path={projectPath}
              workId={workId}
              streaming={streaming && i === messages.length - 1}
              status={
                thinkingSince != null && i === messages.length - 1 ? t('chat.thinking', { s: thinkingSec }) : null
              }
              onGrow={follow}
            />
          ))
        )}
      </div>

      {/* Composer: one field with its actions inside, like modern chat panels. */}
      <div className="chat__composer">
        <div className="chat__field" onMouseDown={(e) => {
          // A click on the field's padding focuses the text, not nothing.
          if (e.target === e.currentTarget) {
            e.preventDefault()
            inputRef.current?.focus()
          }
        }}>
          <textarea
            ref={inputRef}
            className="chat__input"
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send()
              }
            }}
            placeholder={activeProfile ? t('chat.inputPlaceholder') : t('chat.configureFirst')}
            disabled={!projectPath || !activeProfile}
          />
          <div className="chat__field-row">
            <button
              type="button"
              className="chat__icon-btn"
              onClick={() => projectPath && clearChat(projectPath, workId)}
              disabled={messages.length === 0}
              title={t('chat.clear')}
              aria-label={t('chat.clear')}
            >
              <Icon name="trash" size={14} />
            </button>
            <ModelPicker />
            {activeProfile && <EffortPicker />}
            <span className="chat__field-spacer" />
            {streaming ? (
              <button
                type="button"
                className="chat__send is-stop"
                onClick={() => projectPath && stopReply(projectPath, workId)}
                title={t('chat.stop')}
                aria-label={t('chat.stop')}
              >
                <Icon name="stop" size={12} />
              </button>
            ) : (
              <button
                type="button"
                className="chat__send"
                onClick={() => send()}
                disabled={!input.trim() || !projectPath || !activeProfile}
                title={t('chat.send')}
                aria-label={t('chat.send')}
              >
                <Icon name="arrowUp" size={15} stroke={2.4} />
              </button>
            )}
          </div>
        </div>
        {activeProfile?.kind === 'chatgpt-plan' && (
          // Requests of this profile use the user's ChatGPT plan: say so next
          // to the composer, with the way to manage it.
          <div className="chat__plan">
            <span>{t('chat.usingPlan')}</span>
            <a href="https://chatgpt.com/settings/usage" target="_blank" rel="noreferrer">
              {t('ai.chatgptManageUsage')}
            </a>
          </div>
        )}
      </div>

      {dialog &&
        manifest &&
        createPortal(
          <ContextDialog
            tree={manifest.tree}
            activeDocId={activeDocId}
            workName={workName}
            value={picked}
            onChange={chatContext.changeWork}
            allInstructions={chatContext.instructions}
            onChangeAll={chatContext.changeInstructions}
            startInInstructions={dialog === 'instructions'}
            chapters={others}
            chars={othersChars}
            summaries={summaries}
            progress={genProgress}
            canGenerate={!!activeProfile}
            error={genError}
            onGenerate={() => void generateSummaries()}
            onStop={stopSummaries}
            onClose={closeDialog}
          />,
          document.body
        )}
    </div>
  )
}

/** Close a popover on an outside click or Escape. */
function useDismiss(open: boolean, setOpen: (open: boolean) => void, ref: React.RefObject<HTMLElement>): void {
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, setOpen, ref])
}

const EFFORT_LABEL: Record<AiEffort, TranslationKey> = {
  fast: 'ai.effortFast',
  balanced: 'ai.effortBalanced',
  thorough: 'ai.effortThorough'
}
const EFFORT_HINT: Record<AiEffort, TranslationKey> = {
  fast: 'ai.effortFastHint',
  balanced: 'ai.effortBalancedHint',
  thorough: 'ai.effortThoroughHint'
}

/**
 * How hard the model works — for chat, rewriting and proofreading alike, as
 * the speed/thoroughness switch of chat apps. One setting for all profiles.
 */
function EffortPicker(): JSX.Element {
  const t = useT()
  const { settings, patch } = useSettings()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const { ai } = settings
  useDismiss(open, setOpen, ref)

  return (
    <div className="chat__model" ref={ref}>
      <button
        type="button"
        className={`chat__model-btn${open ? ' is-open' : ''}`}
        title={t('chat.effortTitle', { level: t(EFFORT_LABEL[ai.effort]) })}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="chat__model-name">{t(EFFORT_LABEL[ai.effort])}</span>
        <Icon name="chevronDown" size={12} />
      </button>
      {open && (
        <ul className="chat__model-menu chat__model-menu--end" role="menu" aria-label={t('ai.effort')}>
          {AI_EFFORTS.map((level) => (
            <li key={level}>
              <button
                type="button"
                role="menuitemradio"
                aria-checked={level === ai.effort}
                className="chat__model-item chat__model-item--rich"
                onClick={() => {
                  patch({ ai: { ...ai, effort: level } })
                  setOpen(false)
                }}
              >
                <span className="chat__model-text">
                  <span className="chat__model-name">{t(EFFORT_LABEL[level])}</span>
                  <span className="chat__model-hint">{t(EFFORT_HINT[level])}</span>
                </span>
                {level === ai.effort && <Icon name="check" size={13} />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/**
 * The AI profile in use, switchable where the message is written (as chat
 * panels in code editors do): a menu of the profiles and a way to settings.
 */
function ModelPicker(): JSX.Element | null {
  const t = useT()
  const { settings, patch } = useSettings()
  const { openDialog } = useUi()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const { ai } = settings
  const active = ai.profiles.find((p) => p.id === ai.activeProfileId)
  useDismiss(open, setOpen, ref)
  // Nothing to choose from: the empty chat has the button to the settings.
  if (ai.profiles.length === 0) return null

  return (
    <div className="chat__model" ref={ref}>
      <button
        type="button"
        className={`chat__model-btn${open ? ' is-open' : ''}`}
        title={active ? `${t('chat.model')}: ${active.name}` : t('chat.configureAi')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="chat__model-name">{active ? active.name : t('chat.configureAi')}</span>
        <Icon name="chevronDown" size={12} />
      </button>
      {open && (
        <ul className="chat__model-menu" role="menu">
          {ai.profiles.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                role="menuitemradio"
                aria-checked={p.id === ai.activeProfileId}
                className="chat__model-item"
                onClick={() => {
                  patch({ ai: { ...ai, activeProfileId: p.id } })
                  setOpen(false)
                }}
              >
                <span className="chat__model-name">{p.name}</span>
                {p.id === ai.activeProfileId && <Icon name="check" size={13} />}
              </button>
            </li>
          ))}
          <li className="chat__model-sep" role="separator" />
          <li>
            <button
              type="button"
              role="menuitem"
              className="chat__model-item"
              onClick={() => {
                setOpen(false)
                openDialog('settings-ai')
              }}
            >
              {t('chat.configureAi')}
            </button>
          </li>
        </ul>
      )}
    </div>
  )
}
