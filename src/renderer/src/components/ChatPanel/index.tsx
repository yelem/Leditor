import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import ReactMarkdown from 'react-markdown'
import { type AiChatMessage, type AiEffort, AI_EFFORTS } from '@shared/ai-types'
import { pickedDocumentIds } from '@shared/context-selection'
import type { TranslationKey } from '@shared/i18n'
import {
  CHAT_ROLE,
  MAX_CHAPTER_CHARS,
  currentChapterPart,
  fullChaptersPart,
  instructionsPart,
  summariesPart
} from '@shared/chat-prompt'
import { documentToText } from '@shared/document-text'
import { exportWorkId } from '@shared/export-work'
import { useDocVersion, useProject, useSettings, useUi } from '@renderer/store'
import { documentsWithPath, findNodeTitle } from '@renderer/lib/tree'
import { useT } from '@renderer/lib/i18n'
import { flushAll } from '@renderer/lib/flush-registry'
import { ipcErrorText } from '@renderer/lib/ipc-error'
import './chat-panel.css'
import { Icon } from '@renderer/components/common/Icon'
import { ContextDialog } from './ContextDialog'
import { useChatContext } from './use-chat-context'

// Cap on the history that is sent: a long chat must not hit the model's
// context limit. Everything is stored; the model gets the tail within budget.
const MAX_HISTORY_MESSAGES = 30
const MAX_HISTORY_CHARS = 120000

/** Plain text of a chapter as it is on disk. */
async function loadChapterText(projectPath: string, id: string): Promise<string> {
  const doc = await window.api.document.load(projectPath, id)
  return doc ? documentToText(doc) : ''
}

/** History tail within the message and character budgets. */
function trimHistory(history: AiChatMessage[]): AiChatMessage[] {
  const tail: AiChatMessage[] = []
  let chars = 0
  for (let i = history.length - 1; i >= 0; i--) {
    const msg = history[i]
    chars += msg.content.length
    if (tail.length >= MAX_HISTORY_MESSAGES || (tail.length > 0 && chars > MAX_HISTORY_CHARS)) {
      break
    }
    tail.unshift(msg)
  }
  return tail
}

/**
 * One message bubble. Memoized: while a new reply is streaming, completed
 * messages do not re-render — otherwise ReactMarkdown would re-parse the
 * whole history's markup on every streamed frame.
 */
const MessageBubble = memo(function MessageBubble({
  role,
  content,
  streaming,
  placeholder
}: {
  role: AiChatMessage['role']
  content: string
  streaming: boolean
  /** Shown instead of an empty reply while it is still being generated. */
  placeholder: string
}): JSX.Element {
  return (
    <div className={`chat__msg chat__msg--${role}`}>
      <div className="chat__bubble">
        {role === 'assistant' ? (
          streaming ? (
            // While streaming — plain text (no Markdown parsing every frame).
            content || <span className="chat__pending">{placeholder}</span>
          ) : content ? (
            <div className="chat__md">
              <ReactMarkdown>{content}</ReactMarkdown>
            </div>
          ) : (
            ''
          )
        ) : (
          content
        )}
      </div>
    </div>
  )
})

function setLastAssistant(messages: AiChatMessage[], updater: (prev: string) => string): AiChatMessage[] {
  if (messages.length === 0) return messages
  const last = messages[messages.length - 1]
  if (last.role !== 'assistant') return messages
  return [...messages.slice(0, -1), { ...last, content: updater(last.content) }]
}

export function ChatPanel(): JSX.Element {
  const t = useT()
  const { projectPath, manifest, activeDocId } = useProject()
  const docVersion = useDocVersion()
  const { settings } = useSettings()

  const [messages, setMessages] = useState<AiChatMessage[]>([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [includeDoc, setIncludeDoc] = useState(true)
  // Other chapters and instructions belong to the work the open chapter is in
  // (its top-level folder): a project may hold several books.
  const workId = useMemo(
    () => (manifest ? (exportWorkId(manifest.tree, 'current', activeDocId) ?? '') : ''),
    [manifest, activeDocId]
  )
  const workName = manifest && workId ? findNodeTitle(manifest.tree, workId) : null
  const chatContext = useChatContext(projectPath, workId)
  const picked = chatContext.work
  // The dialog with both, and where it starts.
  const [dialog, setDialog] = useState<'chapters' | 'instructions' | null>(null)
  const closeDialog = useCallback(() => setDialog(null), [])
  const [summaries, setSummaries] = useState<Record<string, string>>({})
  // Summary generation: chapters done and in all (null — not running).
  const [genProgress, setGenProgress] = useState<{ done: number; total: number } | null>(null)
  const [genError, setGenError] = useState<string | null>(null)
  const [chapterChars, setChapterChars] = useState(0)
  const [othersChars, setOthersChars] = useState(0)
  // When a reasoning model started deliberating (null — it is not, or the
  // answer has already begun). Only a sign of life: the reasoning text itself
  // is never streamed or stored.
  const [thinkingSince, setThinkingSince] = useState<number | null>(null)
  const [thinkingSec, setThinkingSec] = useState(0)

  const reqRef = useRef<string | null>(null)
  const messagesRef = useRef(messages)
  messagesRef.current = messages
  const pathRef = useRef(projectPath)
  pathRef.current = projectPath
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  // Streaming buffer: accumulated deltas are applied to state once per frame
  // (requestAnimationFrame), not per token — with a fast stream this keeps
  // re-rendering of the growing reply within the frame budget.
  const bufferRef = useRef('')
  const rafRef = useRef<number | null>(null)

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

  // Load history and the summaries cache when a project opens.
  useEffect(() => {
    // A reply still streaming belongs to the previous project: drop it, or it
    // would be appended to — and saved into — the new project's chat.
    const pending = reqRef.current
    if (pending) {
      reqRef.current = null
      bufferRef.current = ''
      setStreaming(false)
      setThinkingSince(null)
      void window.api.ai.abort(pending)
    }
    setDialog(null)
    setGenError(null)
    if (!projectPath) {
      setMessages([])
      setSummaries({})
      return
    }
    let cancelled = false
    window.api.workspace.loadChat(projectPath).then((m) => {
      if (!cancelled) setMessages(m)
    })
    window.api.workspace.loadSummaries(projectPath).then((s) => {
      if (!cancelled) setSummaries(s)
    })
    return () => {
      cancelled = true
    }
  }, [projectPath])

  const saveChat = useCallback((msgs: AiChatMessage[]) => {
    if (pathRef.current) void window.api.workspace.saveChat(pathRef.current, msgs).catch(() => undefined)
  }, [])

  // Merge accumulated deltas into state (called from rAF).
  const flushBuffer = useCallback(() => {
    rafRef.current = null
    const chunk = bufferRef.current
    if (!chunk) return
    bufferRef.current = ''
    setMessages((m) => setLastAssistant(m, (prev) => prev + chunk))
  }, [])

  // End the current request: flush (or discard) the stream buffer, release the
  // UI and save the history. `errorText` replaces the reply when the request
  // failed. Every exit path goes through here — a request that ends without it
  // would leave the panel stuck in the streaming state.
  const finishRequest = useCallback(
    (errorText: string | null) => {
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
      const chunk = bufferRef.current
      bufferRef.current = ''
      if (errorText != null) setMessages((m) => setLastAssistant(m, () => errorText))
      else if (chunk) setMessages((m) => setLastAssistant(m, (prev) => prev + chunk))
      setStreaming(false)
      setThinkingSince(null)
      reqRef.current = null
      // messagesRef updates by the next tick — save then.
      setTimeout(() => saveChat(messagesRef.current), 0)
    },
    [saveChat]
  )

  // The open chapter's part of the context.
  const buildChapterPart = useCallback(async (): Promise<string> => {
    if (!projectPath || !includeDoc || !activeDocId) return ''
    const text = await loadChapterText(projectPath, activeDocId)
    return currentChapterPart(docTitle ?? 'untitled', text)
  }, [projectPath, activeDocId, docTitle, includeDoc])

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
  const rolePart = [CHAT_ROLE, instructionsPart(chatContext.instructions, picked.instructions, workName)]
    .filter(Boolean)
    .join('\n\n')
  const buildContext = async (): Promise<string> =>
    [rolePart, await buildOthersPart(), await buildChapterPart()].filter(Boolean).join('\n\n')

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
  const ctxChars = projectPath ? rolePart.length + chapterChars + othersChars : 0

  // Subscribe to reply streaming.
  useEffect(() => {
    return window.api.ai.onStream((e) => {
      if (e.requestId !== reqRef.current) return
      if (e.type === 'delta') {
        // Accumulate deltas; refresh the screen once per frame.
        bufferRef.current += e.text
        if (rafRef.current == null) rafRef.current = requestAnimationFrame(flushBuffer)
        // The answer has started — the deliberation is over.
        setThinkingSince((since) => (since == null ? since : null))
      } else if (e.type === 'thinking') {
        // Arrives per reasoning token; the timestamp is set once, so the
        // counter measures the whole deliberation and state is not churned.
        setThinkingSince((since) => since ?? Date.now())
      } else if (e.type === 'done') {
        finishRequest(null)
      } else if (e.type === 'error') {
        finishRequest(t('chat.error', { msg: e.error }))
      }
    })
  }, [finishRequest, flushBuffer, t])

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

  // Cancel a pending frame on unmount.
  useEffect(
    () => () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
    },
    []
  )

  // Auto-scroll to the bottom on new messages.
  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages])

  const send = async (): Promise<void> => {
    const text = input.trim()
    if (!text || streaming || !projectPath) return
    const userMsg: AiChatMessage = { role: 'user', content: text }
    const history = [...messages, userMsg]
    setMessages([...history, { role: 'assistant', content: '' }])
    setInput('')
    saveChat(history)

    const requestId = crypto.randomUUID()
    reqRef.current = requestId
    setStreaming(true)
    try {
      // The chapter is read from disk: let the latest edits reach it first.
      await flushAll()
      const context = await buildContext()
      const recent = trimHistory(history)
      const toSend: AiChatMessage[] = [{ role: 'system', content: context }, ...recent]
      await window.api.ai.chat(requestId, toSend)
    } catch (err) {
      // Normally the failure already arrived as an 'error' event, which cleared
      // reqRef. If it did not (the request never reached the model — no profile,
      // no key, a failure while building the context), finish the request here:
      // otherwise the panel would stay in the streaming state and silently
      // swallow every further send.
      if (reqRef.current === requestId) {
        finishRequest(t('chat.error', { msg: ipcErrorText(err) }))
      }
    }
  }

  const stop = (): void => {
    const id = reqRef.current
    if (!id) return
    void window.api.ai.abort(id)
    // The abort is answered by a 'done' event; if the request is already gone in
    // main (nothing to abort), release the UI here so the panel stays usable.
    window.setTimeout(() => {
      if (reqRef.current === id) finishRequest(null)
    }, 1000)
  }

  const clearChat = (): void => {
    setMessages([])
    saveChat([])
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
          <span className="chat__context-title">{t('chat.contextTitle')}</span>
          <span className="chat__ctx-size" title={t('chat.ctxSizeTitle')}>
            {t('chat.ctxChars', { n: ctxChars.toLocaleString() })}
          </span>
        </div>
        <div className="chat__context-row">
          <label className={`chat__chip${includeDoc ? ' is-on' : ''}`}>
            <input
              type="checkbox"
              checked={includeDoc}
              onChange={(e) => setIncludeDoc(e.target.checked)}
            />
            {includeDoc && <Icon name="check" size={12} />}
            <span>{t('chat.currentChapter')}</span>
          </label>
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
      </div>

      <div className="chat__messages" ref={listRef}>
        {!projectPath ? (
          <div className="chat__empty">{t('chat.openProject')}</div>
        ) : !activeProfile ? (
          <div className="chat__empty">
            {t('chat.noProfile')}
          </div>
        ) : messages.length === 0 ? (
          <div className="chat__empty">
            {t('chat.emptyHint')}
          </div>
        ) : (
          messages.map((m, i) => (
            <MessageBubble
              key={i}
              role={m.role}
              content={m.content}
              streaming={streaming && i === messages.length - 1}
              placeholder={
                thinkingSince != null && i === messages.length - 1
                  ? t('chat.thinking', { s: thinkingSec })
                  : '…'
              }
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
                void send()
              }
            }}
            placeholder={activeProfile ? t('chat.inputPlaceholder') : t('chat.configureFirst')}
            disabled={!projectPath || !activeProfile}
          />
          <div className="chat__field-row">
            <button
              type="button"
              className="chat__icon-btn"
              onClick={clearChat}
              disabled={messages.length === 0}
              title={t('chat.clear')}
              aria-label={t('chat.clear')}
            >
              <Icon name="trash" size={14} />
            </button>
            <ModelPicker />
            <EffortPicker />
            <span className="chat__field-spacer" />
            {streaming ? (
              <button
                type="button"
                className="chat__send is-stop"
                onClick={stop}
                title={t('chat.stop')}
                aria-label={t('chat.stop')}
              >
                <Icon name="stop" size={12} />
              </button>
            ) : (
              <button
                type="button"
                className="chat__send"
                onClick={() => void send()}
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
function ModelPicker(): JSX.Element {
  const t = useT()
  const { settings, patch } = useSettings()
  const { openDialog } = useUi()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const { ai } = settings
  const active = ai.profiles.find((p) => p.id === ai.activeProfileId)
  useDismiss(open, setOpen, ref)

  return (
    <div className="chat__model" ref={ref}>
      <button
        type="button"
        className={`chat__model-btn${open ? ' is-open' : ''}`}
        title={active ? `${t('chat.model')}: ${active.name}` : t('chat.configureAi')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (ai.profiles.length > 0 ? setOpen((o) => !o) : openDialog('settings'))}
      >
        <span className="chat__model-name">{active ? active.name : t('chat.configureAi')}</span>
        {ai.profiles.length > 0 && <Icon name="chevronDown" size={12} />}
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
                openDialog('settings')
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
