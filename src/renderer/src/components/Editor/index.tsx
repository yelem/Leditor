import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EditorContent, useEditor, type Editor as TipTapEditor } from '@tiptap/react'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import {
  type DocumentContent,
  type ProjectStats,
  DEFAULT_PROJECT_SETTINGS,
  createEmptyDocument
} from '@shared/project-types'
import { useProject, useSettings, useUi } from '@renderer/store'
import { findNodeTitle } from '@renderer/lib/tree'
import { registerFlusher } from '@renderer/lib/flush-registry'
import { useT } from '@renderer/lib/i18n'
import { ipcErrorText } from '@renderer/lib/ipc-error'
import { editorExtensions } from './extensions'
import { restoreTabHtml, wordSafeHtml, type CopyLook } from './clipboard-tabs'
import { clipboardFragment } from './clipboard-fragment'
import { sliceToPlainText } from './plain-text-clipboard'
import { setTypographyConfig } from './typography'
import { setPagination } from './pagination'
import { setImageContext } from './image'
import { resetEditorContent } from '@renderer/lib/editor-reset'
import { FormatToolbar } from './FormatToolbar'
import { AppearancePopover } from './AppearancePopover'
import { FindBar } from './FindBar'
import { SuggestionsReview } from './SuggestionsReview'
import {
  getSavedSelection,
  getScrollPosition,
  persistScrollPositions,
  setSavedSelection,
  setScrollPosition
} from './scroll-memory'
import {
  type SuggestionItem,
  acceptSuggestion,
  applyReplaceSuggestion,
  buildCharMap,
  collectSuggestions,
  newSid,
  normalizeChar,
  normalizeFragment,
  rejectSuggestion,
  scrollToSuggestion
} from './suggestions'
import { isRealEdit, sameFragment } from '@shared/grammar-filter'
import './editor.css'
import { Icon as UiIcon } from '@renderer/components/common/Icon'
import { formatShortcut } from '@renderer/components/Palette/commands'

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

export function Editor(): JSX.Element {
  const t = useT()
  const {
    projectPath,
    manifest,
    activeDocId,
    updateSettings,
    bumpDocVersion,
    returnCanvasId,
    openCanvas,
    forgetReturnCanvas
  } = useProject()
  const { focusMode, toggleFocus, pendingFind, setPendingFind } = useUi()
  const { settings: globalSettings } = useSettings()
  const autosaveDelay = globalSettings.autosaveDelayMs

  // Apply smart-typography settings to the editor input rules.
  useEffect(() => {
    setTypographyConfig(globalSettings.typography)
  }, [globalSettings.typography])

  const settings = manifest?.settings ?? DEFAULT_PROJECT_SETTINGS
  const docTitle = useMemo(
    () => (manifest && activeDocId ? findNodeTitle(manifest.tree, activeDocId) : null),
    [manifest, activeDocId]
  )

  const [status, setStatus] = useState<SaveStatus>('idle')
  const [docCount, setDocCount] = useState<ProjectStats>({ words: 0, chars: 0 })
  const [projectCount, setProjectCount] = useState<ProjectStats>({ words: 0, chars: 0 })
  const [appearanceOpen, setAppearanceOpen] = useState(false)

  // AI-suggested edits with review.
  const [suggestions, setSuggestions] = useState<SuggestionItem[]>([])
  const [aiBusy, setAiBusy] = useState(false)
  // Progress of the running grammar check (null until main reports any).
  const [aiProgress, setAiProgress] = useState<{
    done: number
    total: number
    thinking: boolean
  } | null>(null)
  const [aiError, setAiError] = useState<string | null>(null)
  const [findOpen, setFindOpen] = useState(false)
  // A project-search hit to open in the find bar (see PendingFind).
  const [findInitial, setFindInitial] = useState<{
    query: string
    caseSensitive: boolean
    index: number
  } | null>(null)
  const [findSeq, setFindSeq] = useState(0)
  // Same as loadedDocIdRef, as state: a pending search hit waits for it.
  const [loadedDocId, setLoadedDocId] = useState<string | null>(null)

  useEffect(() => {
    if (!pendingFind || pendingFind.docId !== loadedDocId) return
    setPendingFind(null)
    setFindInitial({
      query: pendingFind.query,
      caseSensitive: pendingFind.caseSensitive,
      index: pendingFind.index
    })
    setFindSeq((n) => n + 1)
    setFindOpen(true)
  }, [pendingFind, loadedDocId, setPendingFind])
  const reasonsRef = useRef<Map<string, string>>(new Map())

  const scrollRef = useRef<HTMLDivElement>(null)
  // Unsaved edits. `doc` is ProseMirror's immutable document snapshot: keeping
  // it costs nothing per keystroke, and it is serialized only when written.
  // The project path is captured too — switching projects must not write the
  // old chapter into the new project's folder.
  const pendingRef = useRef<{ path: string; docId: string; doc: PMNode } | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const countTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pathRef = useRef(projectPath)
  pathRef.current = projectPath
  // The document whose contents the editor currently shows. It lags behind
  // activeDocId while the next chapter loads; null during that gap, so neither
  // edits nor scroll offsets get attributed to the wrong chapter.
  const loadedDocIdRef = useRef<string | null>(null)

  const refreshProjectStats = useCallback(() => {
    const path = pathRef.current
    if (!path) return
    window.api.project.stats(path).then(setProjectCount).catch(() => undefined)
  }, [])

  const flushSave = useCallback(async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    const pending = pendingRef.current
    pendingRef.current = null
    if (!pending) return
    try {
      await window.api.document.save(
        pending.path,
        pending.docId,
        pending.doc.toJSON() as DocumentContent
      )
      setStatus('saved')
      refreshProjectStats()
      bumpDocVersion()
    } catch {
      // The write failed (disk/permissions/antivirus): put the edits back in
      // the queue unless newer ones arrived meanwhile, and retry later.
      if (!pendingRef.current) pendingRef.current = pending
      setStatus('error')
      if (!timerRef.current) {
        timerRef.current = setTimeout(() => {
          void flushSave()
        }, 5000)
      }
    }
  }, [refreshProjectStats, bumpDocVersion])

  const updateDocCount = useCallback((editor: TipTapEditor) => {
    const cc = editor.storage.characterCount as {
      words: () => number
      characters: () => number
    }
    setDocCount({ words: cc.words(), chars: cc.characters() })
  }, [])

  // The update handler lives in a ref so onUpdate always sees fresh logic.
  const onUpdateRef = useRef<(editor: TipTapEditor) => void>(() => undefined)

  const pageBreaksRef = useRef(false)
  pageBreaksRef.current = Boolean(settings.pageBreaks)

  const editor = useEditor({
    extensions: editorExtensions,
    content: '',
    autofocus: false,
    editorProps: {
      attributes: { class: 'editor__prose', spellcheck: 'true' },
      transformPastedHTML: (html) => restoreTabHtml(clipboardFragment(html)),
      // A direct prop wins over tiptap's own serializer plugin.
      clipboardTextSerializer: sliceToPlainText
    },
    onUpdate: ({ editor }) => onUpdateRef.current(editor),
    // Components that show live editor state subscribe to it themselves
    // (FormatToolbar, FindBar). Re-rendering this whole component on every
    // keystroke was a needless cost on long chapters.
    shouldRerenderOnTransaction: false
  })

  onUpdateRef.current = (ed: TipTapEditor) => {
    // Word counting walks the whole chapter — do it once typing pauses.
    if (countTimerRef.current) clearTimeout(countTimerRef.current)
    countTimerRef.current = setTimeout(() => {
      countTimerRef.current = null
      if (!ed.isDestroyed) updateDocCount(ed)
    }, 300)
    const docId = loadedDocIdRef.current
    const path = pathRef.current
    if (!path || !docId) return
    pendingRef.current = { path, docId, doc: ed.state.doc }
    setStatus('saving')
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      void flushSave()
    }, autosaveDelay)
  }

  // Pictures: which project they are stored in, where their errors show.
  // Declared before the content-loading effect, which renders them.
  useEffect(() => {
    setImageContext({ projectPath, editor: editor ?? null, onError: setAiError })
    return () => setImageContext({ editor: null })
  }, [projectPath, editor])

  // Copied html for Word and the like. Runs after ProseMirror's own copy/cut
  // handler has populated clipboardData and rewrites the html flavor: the
  // editor's paragraph look is inlined (Word otherwise adds its own spacing
  // between paragraphs and its own font), and tabs and space runs are written
  // in Word's markup (its importer drops them regardless of CSS).
  const copyLookRef = useRef<CopyLook>({ fontFamily: '', fontSize: 16, lineHeight: 1.6 })
  copyLookRef.current = {
    fontFamily: settings.fontFamily,
    fontSize: settings.fontSize,
    lineHeight: settings.lineHeight
  }
  useEffect(() => {
    if (!editor) return
    const dom = editor.view.dom
    const shapeHtml = (e: ClipboardEvent): void => {
      const html = e.clipboardData?.getData('text/html')
      if (!html) return
      e.clipboardData?.setData('text/html', wordSafeHtml(html, copyLookRef.current))
    }
    dom.addEventListener('copy', shapeHtml)
    dom.addEventListener('cut', shapeHtml)
    return () => {
      dom.removeEventListener('copy', shapeHtml)
      dom.removeEventListener('cut', shapeHtml)
    }
  }, [editor])

  // Load contents on document switch; save the previous one on leave.
  useEffect(() => {
    if (!editor) return
    loadedDocIdRef.current = null
    setLoadedDocId(null)
    if (!projectPath || !activeDocId) {
      resetEditorContent(editor, createEmptyDocument())
      setDocCount({ words: 0, chars: 0 })
      return
    }
    let cancelled = false
    setStatus('idle')
    window.api.document
      .load(projectPath, activeDocId)
      .then((doc) => {
        if (cancelled || editor.isDestroyed) return
        resetEditorContent(editor, doc ?? createEmptyDocument(), getSavedSelection(projectPath, activeDocId))
        // Page view: lay out the pages now. The saved offset was taken with
        // the page gaps in place; restored onto the text without them, the
        // view showed another passage for a frame and then slid when the
        // gaps arrived.
        if (pageBreaksRef.current) setPagination(editor.view, true, true)
        // ProseMirror renders synchronously, so the new height is already
        // there: put the chapter back where it was left.
        const scroll = scrollRef.current
        if (scroll) scroll.scrollTop = getScrollPosition(projectPath, activeDocId)
        loadedDocIdRef.current = activeDocId
        setLoadedDocId(activeDocId)
        updateDocCount(editor)
        // Restore unfinished suggestions from the document.
        setSuggestions(collectSuggestions(editor, reasonsRef.current))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
      loadedDocIdRef.current = null
      // Still holds this chapter's edits: the next one is not loaded yet.
      void flushSave()
    }
  }, [editor, projectPath, activeDocId, flushSave, updateDocCount])

  // Track the scroll offset of the chapter on screen. Ignored while a chapter
  // is being swapped in — the browser clamps the offset to the new length and
  // reports that as a scroll.
  useEffect(() => {
    const scroll = scrollRef.current
    if (!scroll || !projectPath) return
    const onScroll = (): void => {
      const docId = loadedDocIdRef.current
      if (docId) setScrollPosition(projectPath, docId, scroll.scrollTop)
    }
    scroll.addEventListener('scroll', onScroll, { passive: true })
    return () => scroll.removeEventListener('scroll', onScroll)
  }, [projectPath])

  useEffect(() => registerFlusher(persistScrollPositions), [])

  // Remember where the caret is in each chapter (restored on coming back).
  useEffect(() => {
    if (!editor || !projectPath) return
    const remember = (): void => {
      const docId = loadedDocIdRef.current
      if (docId) setSavedSelection(projectPath, docId, editor.state.selection.toJSON() as never)
    }
    editor.on('selectionUpdate', remember)
    return () => {
      editor.off('selectionUpdate', remember)
    }
  }, [editor, projectPath])

  // Pending word-count timer must not outlive the editor.
  useEffect(
    () => () => {
      if (countTimerRef.current) clearTimeout(countTimerRef.current)
    },
    []
  )

  // Whole-project stats when a project opens.
  useEffect(() => {
    if (projectPath) refreshProjectStats()
    else setProjectCount({ words: 0, chars: 0 })
  }, [projectPath, refreshProjectStats])

  // Typewriter mode: keep the caret line centered.
  useEffect(() => {
    if (!editor || !settings.typewriterMode) return
    // Not for the mouse: a click or a drag would pull the text away from
    // under the pointer (and a drag would chase the moving text). ProseMirror
    // marks only the first moments of a drag as the pointer's, so the button
    // is tracked too.
    let mouseDown = false
    const onDown = (): void => {
      mouseDown = true
    }
    const onUp = (): void => {
      mouseDown = false
    }
    editor.view.dom.addEventListener('mousedown', onDown)
    window.addEventListener('mouseup', onUp, true)
    window.addEventListener('blur', onUp)
    const center = ({ transaction }: { transaction: Transaction }): void => {
      if (mouseDown || transaction.getMeta('pointer')) return
      const scroll = scrollRef.current
      if (!scroll) return
      const pos = editor.state.selection.head
      const coords = editor.view.coordsAtPos(pos)
      const rect = scroll.getBoundingClientRect()
      const target = coords.top - rect.top - rect.height / 2 + scroll.scrollTop
      scroll.scrollTo({ top: target })
    }
    editor.on('selectionUpdate', center)
    editor.on('update', center)
    return () => {
      editor.view.dom.removeEventListener('mousedown', onDown)
      window.removeEventListener('mouseup', onUp, true)
      window.removeEventListener('blur', onUp)
      editor.off('selectionUpdate', center)
      editor.off('update', center)
    }
  }, [editor, settings.typewriterMode])

  // Flush unsaved changes on unmount.
  useEffect(() => {
    return () => {
      void flushSave()
    }
  }, [flushSave])

  // Register in the shared registry: flushed before window close and backup restore.
  useEffect(() => registerFlusher(flushSave), [flushSave])

  const refreshSuggestions = useCallback(() => {
    if (editor) setSuggestions(collectSuggestions(editor, reasonsRef.current))
  }, [editor])

  // Scroll so the current selection lands roughly at the center.
  // Near the document end the browser clamps scrolling — standard behavior.
  const centerSelection = useCallback(() => {
    const scroll = scrollRef.current
    if (!editor || !scroll) return
    requestAnimationFrame(() => {
      try {
        const coords = editor.view.coordsAtPos(editor.state.selection.from)
        const rect = scroll.getBoundingClientRect()
        const target = coords.top - rect.top - rect.height / 2 + scroll.scrollTop
        scroll.scrollTo({ top: Math.max(0, target), behavior: 'smooth' })
      } catch {
        /* the position may have disappeared — ignore */
      }
    })
  }, [editor])

  const applyGrammarEdits = useCallback(
    (from: number, to: number, edits: Array<{ original: string; suggestion: string; reason: string }>) => {
      if (!editor) return
      const map = buildCharMap(editor, from, to)
      // Normalized haystack 1:1 with map — tolerates quote/dash/space differences.
      const hay = map.map((m) => normalizeChar(m.ch)).join('')
      const used: Array<[number, number]> = []
      const located: Array<{ from: number; to: number; original: string; suggestion: string; reason: string }> = []

      // Main has filtered already; this is the last guard, and the only one
      // that sees the document's own characters.
      const real = edits.filter(isRealEdit)
      for (const e of real) {
        const needle = normalizeFragment(e.original)
        if (!needle) continue
        // First occurrence not overlapping already-claimed edits (order irrelevant).
        let at = 0
        let idx = -1
        for (;;) {
          const cand = hay.indexOf(needle, at)
          if (cand === -1) break
          const end = cand + needle.length
          if (!used.some(([s, en]) => cand < en && end > s)) {
            idx = cand
            break
          }
          at = cand + 1
        }
        if (idx === -1) continue
        const end = idx + needle.length
        used.push([idx, end])
        // The deletion part gets the actual document text, not the model's
        // version — so rejecting the edit restores the original characters.
        const realOriginal = map.slice(idx, end).map((m) => m.ch).join('')
        // Matched fuzzily, the "fix" can turn out to be the text as it stands.
        if (sameFragment(realOriginal, e.suggestion)) continue
        located.push({
          from: map[idx].pos,
          to: map[end - 1].pos + 1,
          original: realOriginal,
          suggestion: e.suggestion,
          reason: e.reason
        })
      }

      // Apply right-to-left so positions do not shift.
      located.sort((a, b) => b.from - a.from)
      for (const l of located) {
        const sid = newSid()
        reasonsRef.current.set(sid, l.reason || t('editor.editReason'))
        applyReplaceSuggestion(editor, l.from, l.to, l.original, l.suggestion, sid)
      }
      refreshSuggestions()
      if (located.length > 0) {
        const first = collectSuggestions(editor, reasonsRef.current)[0]
        if (first) {
          scrollToSuggestion(editor, first.sid)
          centerSelection()
        }
      } else if (real.length === 0) {
        setAiError(t('editor.noEdits'))
      } else {
        setAiError(t('editor.matchFailed'))
      }
    },
    [editor, refreshSuggestions, centerSelection, t]
  )

  // The editor's current AI request — for user cancellation.
  const aiRequestRef = useRef<string | null>(null)

  const runAction = useCallback(
    async (kind: 'grammar') => {
      if (!editor) return
      const { from, to, empty } = editor.state.selection
      if (empty) {
        setAiError(t('editor.selectFragment'))
        return
      }
      const text = editor.state.doc.textBetween(from, to, '\n')
      if (!text.trim()) return
      const requestId = crypto.randomUUID()
      aiRequestRef.current = requestId
      setAiBusy(true)
      setAiProgress(null)
      setAiError(null)
      try {
        if (kind === 'grammar') {
          const edits = await window.api.ai.grammar(requestId, text)
          applyGrammarEdits(from, to, edits)
        }
      } catch (err) {
        // A cancelled request is not shown as an error.
        if (aiRequestRef.current === requestId) {
          setAiError(ipcErrorText(err))
        }
      } finally {
        if (aiRequestRef.current === requestId) aiRequestRef.current = null
        setAiBusy(false)
        setAiProgress(null)
      }
    },
    [editor, applyGrammarEdits, refreshSuggestions, t]
  )

  const cancelAction = useCallback(() => {
    const id = aiRequestRef.current
    if (id) {
      aiRequestRef.current = null
      void window.api.ai.abort(id)
    }
  }, [])

  // Progress of the editor's own grammar request only.
  useEffect(() => {
    return window.api.ai.onGrammarProgress((p) => {
      if (p.requestId !== aiRequestRef.current) return
      setAiProgress({ done: p.done, total: p.total, thinking: p.thinking })
    })
  }, [])

  // AI actions from the context menu (right click).
  useEffect(() => {
    return window.api.editor.onAiAction((kind) => {
      void runAction(kind)
    })
  }, [runAction])

  // Ctrl+F — find/replace.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // e.code (physical key), not e.key — independent of keyboard layout.
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.code === 'KeyF') {
        if (!projectPath || !activeDocId) return
        e.preventDefault()
        setFindOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [projectPath, activeDocId])

  const onAccept = useCallback(
    (sid: string) => {
      if (!editor) return
      acceptSuggestion(editor, sid)
      reasonsRef.current.delete(sid)
      refreshSuggestions()
    },
    [editor, refreshSuggestions]
  )
  const onReject = useCallback(
    (sid: string) => {
      if (!editor) return
      rejectSuggestion(editor, sid)
      reasonsRef.current.delete(sid)
      refreshSuggestions()
    },
    [editor, refreshSuggestions]
  )
  const onAcceptAll = useCallback(() => {
    if (!editor) return
    suggestions.forEach((s) => acceptSuggestion(editor, s.sid))
    reasonsRef.current.clear()
    refreshSuggestions()
  }, [editor, suggestions, refreshSuggestions])
  const onRejectAll = useCallback(() => {
    if (!editor) return
    suggestions.forEach((s) => rejectSuggestion(editor, s.sid))
    reasonsRef.current.clear()
    refreshSuggestions()
  }, [editor, suggestions, refreshSuggestions])

  // Page view: on/off, and a recount when the text's metrics change.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    // After React has applied the new page style.
    const id = requestAnimationFrame(() => {
      if (!editor.isDestroyed) setPagination(editor.view, Boolean(settings.pageBreaks))
    })
    return () => cancelAnimationFrame(id)
  }, [
    editor,
    settings.pageBreaks,
    settings.fontFamily,
    settings.fontSize,
    settings.lineHeight,
    settings.editorWidth,
    loadedDocId
  ])

  if (!projectPath) {
    return (
      <div className="editor editor--empty">
        <p>{t('editor.emptyProject')}</p>
      </div>
    )
  }

  // A chapter that has not been edited since it was opened is on disk as it
  // is, so it reads as saved too.
  const statusLabel =
    status === 'saving'
      ? t('editor.statusSaving')
      : status === 'error'
        ? t('editor.statusError')
        : t('editor.statusSaved')

  const pageStyle = {
    maxWidth: settings.editorWidth,
    fontFamily: settings.fontFamily,
    fontSize: settings.fontSize,
    lineHeight: settings.lineHeight
  }

  return (
    <div className="editor">
      <div className="editor__toolbar-wrap">
        <FormatToolbar
          editor={editor}
          appearanceOpen={appearanceOpen}
          onToggleAppearance={() => setAppearanceOpen((v) => !v)}
        />
        {appearanceOpen && (
          <AppearancePopover
            settings={settings}
            onChange={updateSettings}
            onClose={() => setAppearanceOpen(false)}
          />
        )}
      </div>

      {returnCanvasId && (
        <div className="editor__return">
          <button type="button" className="editor__return-btn" onClick={() => openCanvas(returnCanvasId)}>
            <UiIcon name="arrowLeft" size={14} />
            {t('canvas.back', { name: findNodeTitle(manifest?.tree ?? [], returnCanvasId) ?? '' })}
          </button>
          <button type="button" className="editor__return-close" onClick={forgetReturnCanvas} aria-label={t('common.close')}>
            <UiIcon name="x" size={13} />
          </button>
        </div>
      )}

      {findOpen && (
        <FindBar
          key={findSeq}
          editor={editor}
          initial={findInitial ?? undefined}
          onNavigate={centerSelection}
          onClose={() => {
            setFindOpen(false)
            setFindInitial(null)
            editor?.commands.clearSearch()
          }}
        />
      )}

      {suggestions.length > 0 && (
        <SuggestionsReview
          items={suggestions}
          onAccept={onAccept}
          onReject={onReject}
          onAcceptAll={onAcceptAll}
          onRejectAll={onRejectAll}
          onGoto={(sid) => {
            if (editor) {
              scrollToSuggestion(editor, sid)
              centerSelection()
            }
          }}
        />
      )}

      {aiError && (
        <div className="editor__ai-error" role="alert">
          <span>{aiError}</span>
          <button type="button" onClick={() => setAiError(null)} aria-label={t('common.close')}>
            <UiIcon name="x" />
          </button>
        </div>
      )}

      <div
        className={`editor__scroll${settings.typewriterMode ? ' is-typewriter' : ''}`}
        ref={scrollRef}
        data-ready={!activeDocId || loadedDocId === activeDocId || undefined}
      >
        {activeDocId ? (
          <div className="editor__page" style={pageStyle}>
            <h1 className="editor__doc-title">{docTitle ?? t('editor.document')}</h1>
            <EditorContent editor={editor} />
          </div>
        ) : (
          <div className="editor__hint">{t('editor.pickDocument')}</div>
        )}
      </div>

      <footer className="editor__status">
        <span>{t('editor.words', { n: docCount.words })}</span>
        <span>{t('editor.chars', { n: docCount.chars })}</span>
        <span className="editor__status-project">{t('editor.projectWords', { n: projectCount.words })}</span>
        <span className={`editor__status-save is-${status === 'error' ? 'error' : status === 'saving' ? 'saving' : 'saved'}`}>
          {status !== 'saving' && status !== 'error' && <UiIcon name="check" size={12} />}
          {statusLabel}
        </span>
        <button
          type="button"
          className="editor__status-btn"
          // A click must not leave focus (and its ring) on the button.
          onMouseDown={(e) => e.preventDefault()}
          onClick={toggleFocus}
          title={
            focusMode
              ? t('editor.exitFocus')
              : `${t('editor.focusTitle')} (${formatShortcut({ code: 'KeyD', shift: true })})`
          }
          aria-label={focusMode ? t('editor.exitFocus') : t('editor.focusTitle')}
        >
          <UiIcon name={focusMode ? 'minimize' : 'maximize'} size={13} />
        </button>
      </footer>

      {aiBusy && (
        <div className="editor__ai-busy" role="status" aria-live="polite">
          <span className="editor__ai-spinner" aria-hidden="true" />
          <div className="editor__ai-text">
            <span className="editor__ai-title">{t('editor.grammarChecking')}</span>
            <span className="editor__ai-detail">
              {[
                aiProgress && aiProgress.total > 1
                  ? t('editor.grammarChunk', {
                      done: Math.min(aiProgress.done + 1, aiProgress.total),
                      total: aiProgress.total
                    })
                  : null,
                aiProgress?.thinking ? t('editor.grammarThinking') : null
              ]
                .filter((part): part is string => part !== null)
                .map((part, i) => (i > 0 ? part[0].toLocaleLowerCase() + part.slice(1) : part))
                .join(', ') || t('editor.grammarWaiting')}
            </span>
            {aiProgress && aiProgress.total > 1 && (
              <span className="editor__ai-bar" aria-hidden="true">
                <span
                  className="editor__ai-bar-fill"
                  style={{ width: `${(aiProgress.done / aiProgress.total) * 100}%` }}
                />
              </span>
            )}
          </div>
          <button type="button" className="btn editor__ai-cancel" onClick={cancelAction}>
            {t('common.cancel')}
          </button>
        </div>
      )}
    </div>
  )
}
