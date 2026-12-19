import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import { type AiChatMessage, type AiEffort, AI_EFFORTS } from '@shared/ai-types'
import type { TranslationKey } from '@shared/i18n'
import { documentToText } from '@shared/document-text'
import { useDocVersion, useProject, useSettings, useUi } from '@renderer/store'
import { collectDocuments, findNodeTitle } from '@renderer/lib/tree'
import { useT } from '@renderer/lib/i18n'
import { flushAll } from '@renderer/lib/flush-registry'
import { ipcErrorText } from '@renderer/lib/ipc-error'
import './chat-panel.css'
import { Icon } from '@renderer/components/common/Icon'

// Guard against oversized sends (a typical chapter fits entirely).
const MAX_DOC_CONTEXT = 200000
// Cap on the history that is sent: a long chat must not hit the model's
// context limit. Everything is stored; the model gets the tail within budget.
const MAX_HISTORY_MESSAGES = 30
const MAX_HISTORY_CHARS = 120000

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
// Base assistant role. Generic on purpose: the concrete task is set by the
// user's message; the model answers to the point, in the user's language.
const SYSTEM_PREFIX =
  'You are a writer’s assistant built into a book editor. You help with everything related to the text: plot, characters, world, style, wording, facts, ideas, edits and translations — the specific task is set by the user in their message. Answer to the point and without fluff: only useful content, no needless introductions, repetition or self-description. Reply in the language the user addresses you in. If book context is attached below, rely on it.'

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
  const [includeSummaries, setIncludeSummaries] = useState(false)
  const [summaries, setSummaries] = useState<Record<string, string>>({})
  const [genBusy, setGenBusy] = useState(false)
  const [ctxChars, setCtxChars] = useState(0)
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

  // Build the context for the model.
  const buildContext = useCallback(async (): Promise<string> => {
    if (!projectPath || !manifest) return ''
    const parts: string[] = []

    if (includeDoc && activeDocId) {
      const doc = await window.api.document.load(projectPath, activeDocId)
      if (doc) {
        let text = documentToText(doc)
        if (text.length > MAX_DOC_CONTEXT) text = text.slice(0, MAX_DOC_CONTEXT) + '…'
        if (text) parts.push(`[Current chapter: ${docTitle ?? 'untitled'}]\n${text}`)
      }
    }

    if (includeSummaries) {
      const others = collectDocuments(manifest.tree)
        .filter((d) => d.id !== activeDocId && summaries[d.id])
        .map((d) => `- ${d.title}: ${summaries[d.id]}`)
      if (others.length > 0) parts.push(`[Short summaries of other chapters]\n${others.join('\n')}`)
    }

    // The base role is always sent; book context only when selected.
    const context = parts.length > 0 ? `\n\n${parts.join('\n\n')}` : ''
    return `${SYSTEM_PREFIX}${context}`
    // docVersion — recompute after a chapter autosave.
  }, [projectPath, manifest, activeDocId, docTitle, includeDoc, includeSummaries, summaries, docVersion])

  // Estimate the context size (for the what-the-model-sees indicator).
  useEffect(() => {
    let cancelled = false
    buildContext().then((s) => {
      if (!cancelled) setCtxChars(s.length)
    })
    return () => {
      cancelled = true
    }
  }, [buildContext])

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
      const toSend: AiChatMessage[] = context
        ? [{ role: 'system', content: context }, ...recent]
        : recent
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

  // Active summary-generation request (for stopping).
  const genReqRef = useRef<string | null>(null)

  const generateSummaries = async (): Promise<void> => {
    if (!projectPath || !manifest || genBusy) return
    setGenBusy(true)
    const next = { ...summaries }
    try {
      for (const d of collectDocuments(manifest.tree)) {
        // The user pressed Stop — stop iterating chapters.
        if (genReqRef.current === 'stopped') break
        const doc = await window.api.document.load(projectPath, d.id)
        if (!doc) continue
        let text = documentToText(doc)
        if (text.trim().length < 20) continue
        if (text.length > MAX_DOC_CONTEXT) text = text.slice(0, MAX_DOC_CONTEXT) + '…'
        const requestId = crypto.randomUUID()
        genReqRef.current = requestId
        try {
          next[d.id] = (
            await window.api.ai.improve(
              requestId,
              text,
              'Write a very short summary of this fragment in 1–2 sentences, in the language of the fragment.'
            )
          ).trim()
          setSummaries({ ...next })
          await window.api.workspace.saveSummaries(projectPath, next)
        } catch {
          /* skip the chapter on error; on stop the loop breaks above */
        }
      }
    } finally {
      genReqRef.current = null
      setGenBusy(false)
    }
  }

  // The input grows with its text, up to a limit, then scrolls.
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`
  }, [input])

  const stopSummaries = (): void => {
    const id = genReqRef.current
    genReqRef.current = 'stopped'
    if (id && id !== 'stopped') void window.api.ai.abort(id)
  }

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
          <label className={`chat__chip${includeSummaries ? ' is-on' : ''}`}>
            <input
              type="checkbox"
              checked={includeSummaries}
              onChange={(e) => setIncludeSummaries(e.target.checked)}
            />
            {includeSummaries && <Icon name="check" size={12} />}
            <span>{t('chat.otherChapters')}</span>
          </label>
          <button
            type="button"
            className="chat__gen"
            onClick={() => (genBusy ? stopSummaries() : void generateSummaries())}
            disabled={!projectPath}
            title={t('chat.genTitle')}
          >
            {!genBusy && <Icon name="refresh" size={12} />}
            {genBusy ? t('chat.stopGen') : t('chat.generate')}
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
