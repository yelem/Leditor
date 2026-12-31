import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { EditorContent, useEditor, type Editor as TipTapEditor } from '@tiptap/react'
import type { Transaction } from '@tiptap/pm/state'
import {
  type ProjectStats,
  DEFAULT_PROJECT_SETTINGS,
  createEmptyDocument
} from '@shared/project-types'
import { useProject, useSettings, useUi } from '@renderer/store'
import { findNodeTitle } from '@renderer/lib/tree'
import { registerFlusher } from '@renderer/lib/flush-registry'
import { takesFocus } from '@renderer/lib/focus-chapter'
import { type ChapterEdit, chaptersFailing, chaptersUnsaved, onChapterWritten, readChapter, writeChapter } from '@renderer/lib/chapter-io'
import type { Pane } from '@renderer/store/panes'
import { useT } from '@renderer/lib/i18n'
import { ipcErrorText } from '@renderer/lib/ipc-error'
import { editorExtensions } from './extensions'
import { pageClass } from './page-class'
import { restoreTabHtml, wordSafeHtml, type CopyLook } from './clipboard-tabs'
import { clipboardFragment } from './clipboard-fragment'
import { closeHistory } from '@tiptap/pm/history'
import { sliceToPlainText } from './plain-text-clipboard'
import { setPagination } from './pagination'
import { setImageContext } from './image'
import { parseContent, recallHistory, rememberHistory, resetEditorContent } from '@renderer/lib/editor-reset'
import { DocTitle } from './DocTitle'
import { FindBar } from './FindBar'
import { type FindCall, useFindKeys } from './find-options'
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
  applyReplaceSuggestion,
  buildCharMap,
  collectSuggestions,
  decideSuggestions,
  newSid,
  readMap,
  scrollToSuggestion,
  spacesIn
} from './suggestions'
import type { GrammarEdit } from '@shared/ai-types'
import { isRealEdit } from '@shared/grammar-filter'
import { locateEdits } from '@shared/edit-locate'
import { type PlacedEdits, takeTask, useWaitingTask } from './editor-tasks'
import { useZoom } from './use-zoom'
import { LoadProblem } from './LoadProblem'
import { Icon as UiIcon } from '@renderer/components/common/Icon'
import { formatShortcut } from '@renderer/components/Palette/commands'

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

/** Someone who types without a pause is still saved this often. */
const LONGEST_UNSAVED_MS = 5000

/** The tree has the chapter, the folder has no file for it. */
class MissingChapter extends Error {}

interface EditorPaneProps {
  pane: Pane
  /** This pane has the toolbar, Ctrl+F and the AI actions. */
  active: boolean
  /** Other chapters are open next to this one. */
  split: boolean
  /** The rightmost one: has the button of the focus mode. */
  last: boolean
  zoom: number
  onZoom: (zoom: number) => void
  /** The pane's editor, for the toolbar; null when the pane closes. */
  onEditor: (id: string, editor: TipTapEditor | null) => void
}

/** One open chapter: its text, find bar, suggested edits and status bar. */
export function EditorPane({ pane, active, split, last, zoom, onZoom, onEditor }: EditorPaneProps): JSX.Element {
  const t = useT()
  const {
    projectPath,
    manifest,
    bumpDocVersion
  } = useProject()
  const chapterId = pane.docId
  const { focusMode, toggleFocus, pendingFind, setPendingFind, openVersions } = useUi()
  const { settings: globalSettings } = useSettings()
  const autosaveDelay = globalSettings.autosaveDelayMs

  const settings = manifest?.settings ?? DEFAULT_PROJECT_SETTINGS
  const docTitle = useMemo(
    () => (manifest && chapterId ? findNodeTitle(manifest.tree, chapterId) : null),
    [manifest, chapterId]
  )

  const [status, setStatus] = useState<SaveStatus>('idle')
  const [docCount, setDocCount] = useState<ProjectStats>({ words: 0, chars: 0 })
  const [projectCount, setProjectCount] = useState<ProjectStats>({ words: 0, chars: 0 })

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
  const [findCall, setFindCall] = useState<FindCall>({ n: 0 })
  const callFind = useCallback((call: Omit<FindCall, 'n'>) => {
    setFindOpen(true)
    setFindCall(({ n }) => ({ ...call, n: n + 1 }))
  }, [])
  /** Why the chapter cannot be shown, if it cannot. */
  const [loadProblem, setLoadProblem] = useState<'missing' | 'unreadable' | null>(null)
  const [loadTry, setLoadTry] = useState(0)
  /** A chapter without a file that the user agreed to begin anew. */
  const startEmptyRef = useRef<string | null>(null)
  // Same as loadedDocIdRef, as state: a pending search hit waits for it.
  const [loadedDocId, setLoadedDocId] = useState<string | null>(null)

  useEffect(() => {
    if (!pendingFind || pendingFind.docId !== loadedDocId) return
    setPendingFind(null)
    // Without a query only the bar is asked for (the "find in chapter" command).
    if (!pendingFind.query) return callFind({ replace: pendingFind.replace })
    setFindCall({ n: 0 })
    setFindInitial({
      query: pendingFind.query,
      caseSensitive: pendingFind.caseSensitive,
      index: pendingFind.index
    })
    setFindSeq((n) => n + 1)
    setFindOpen(true)
  }, [pendingFind, loadedDocId, setPendingFind, callFind])
  const reasonsRef = useRef<Map<string, string>>(new Map())

  const scrollRef = useRef<HTMLDivElement>(null)
  // Unsaved edits. `doc` is ProseMirror's immutable document snapshot: keeping
  // it costs nothing per keystroke, and it is serialized only when written.
  // The project path is captured too — switching projects must not write the
  // old chapter into the new project's folder.
  const pendingRef = useRef<ChapterEdit | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** When the first edit that is not written yet was made. */
  const dirtySinceRef = useRef<number | null>(null)
  const countTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pathRef = useRef(projectPath)
  pathRef.current = projectPath
  const splitRef = useRef(split)
  splitRef.current = split
  // The document whose contents the editor currently shows. It lags behind
  // chapterId while the next chapter loads; null during that gap, so neither
  // edits nor scroll offsets get attributed to the wrong chapter.
  const loadedDocIdRef = useRef<string | null>(null)

  const refreshProjectStats = useCallback(() => {
    const path = pathRef.current
    // Several panes have no room for the count.
    if (!path || splitRef.current) return
    window.api.project.stats(path).then(setProjectCount).catch(() => undefined)
  }, [])

  const flushSave = useCallback(async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    dirtySinceRef.current = null
    const pending = pendingRef.current
    pendingRef.current = null
    if (!pending) return
    try {
      await writeChapter(pending)
      refreshProjectStats()
      bumpDocVersion()
    } catch {
      // Kept and retried by chapter-io; the status is set below.
    }
  }, [refreshProjectStats, bumpDocVersion])

  // Told about every write, also of a chapter that was open here before:
  // "Saved" is said only when nothing at all is left to write.
  useEffect(
    () =>
      onChapterWritten(() => {
        if (chaptersFailing()) setStatus('error')
        else if (!chaptersUnsaved() && !pendingRef.current) setStatus('saved')
      }),
    []
  )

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
      if (ed.isDestroyed) return
      updateDocCount(ed)
      // Undo and typing also take edits away and bring them back.
      const now = collectSuggestions(ed, reasonsRef.current)
      setSuggestions((was) => (JSON.stringify(was) === JSON.stringify(now) ? was : now))
    }, 300)
    const docId = loadedDocIdRef.current
    const path = pathRef.current
    if (!path || !docId) return
    pendingRef.current = { path, docId, doc: ed.state.doc }
    setStatus('saving')
    if (timerRef.current) clearTimeout(timerRef.current)
    // After a pause in typing, but someone who never pauses is saved too.
    dirtySinceRef.current ??= Date.now()
    const left = dirtySinceRef.current + LONGEST_UNSAVED_MS - Date.now()
    timerRef.current = setTimeout(() => {
      void flushSave()
    }, Math.max(0, Math.min(autosaveDelay, left)))
  }

  // Pictures: which project they are stored in, where their errors show.
  // Declared before the content-loading effect, which renders them.
  useEffect(() => setImageContext({ projectPath }), [projectPath])
  useEffect(() => {
    if (!active) return
    setImageContext({ editor: editor ?? null, onError: setAiError })
    return () => setImageContext({ editor: null })
  }, [active, editor])

  // Before the first paint: the toolbar shows with its buttons at once.
  useLayoutEffect(() => {
    onEditor(pane.id, editor)
    return () => onEditor(pane.id, null)
  }, [onEditor, pane.id, editor])

  const pageZoom = useZoom({ editor, scrollRef, zoom, onZoom, active, pages: Boolean(settings.pageBreaks) })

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
    setLoadProblem(null)
    if (!projectPath || !chapterId) {
      resetEditorContent(editor, createEmptyDocument())
      setDocCount({ words: 0, chars: 0 })
      return
    }
    let cancelled = false
    setStatus(chaptersFailing() ? 'error' : 'idle')
    readChapter(projectPath, chapterId)
      .then((doc) => {
        if (cancelled || editor.isDestroyed) return
        if (!doc && startEmptyRef.current !== chapterId) throw new MissingChapter()
        startEmptyRef.current = null
        resetEditorContent(
          editor,
          doc ?? createEmptyDocument(),
          getSavedSelection(projectPath, chapterId),
          recallHistory(projectPath, chapterId)
        )
        editor.setEditable(true, false)
        // Page view: lay out the pages now. The saved offset was taken with
        // the page gaps in place; restored onto the text without them, the
        // view showed another passage for a frame and then slid when the
        // gaps arrived.
        if (pageBreaksRef.current) setPagination(editor.view, true, true)
        // ProseMirror renders synchronously, so the new height is already
        // there: put the chapter back where it was left.
        const scroll = scrollRef.current
        if (scroll) scroll.scrollTop = getScrollPosition(projectPath, chapterId)
        loadedDocIdRef.current = chapterId
        setLoadedDocId(chapterId)
        updateDocCount(editor)
        if (takesFocus(chapterId)) editor.view.focus()
        // Restore unfinished suggestions from the document.
        setSuggestions(collectSuggestions(editor, reasonsRef.current))
      })
      .catch((err: unknown) => {
        if (cancelled || editor.isDestroyed) return
        // Never the text of another chapter under this title, and nothing may
        // be typed: it would have nowhere to go, or replace what is there.
        resetEditorContent(editor, createEmptyDocument())
        editor.setEditable(false, false)
        setDocCount({ words: 0, chars: 0 })
        setSuggestions([])
        setLoadProblem(err instanceof MissingChapter ? 'missing' : 'unreadable')
      })
    return () => {
      cancelled = true
      if (loadedDocIdRef.current === chapterId && !editor.isDestroyed) {
        rememberHistory(projectPath, chapterId, editor.state)
      }
      loadedDocIdRef.current = null
      // Still holds this chapter's edits: the next one is not loaded yet.
      void flushSave()
    }
  }, [editor, projectPath, chapterId, loadTry, flushSave, updateDocCount])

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
    if (projectPath && !split) refreshProjectStats()
    // The manifest: chapters come and go, a backup is restored.
  }, [projectPath, split, manifest, refreshProjectStats])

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
        const by = coords.top - rect.top - rect.height / 2
        // Sliding through the whole chapter takes long and shows nothing: straight there.
        const behavior = Math.abs(by) < rect.height * 1.5 ? 'smooth' : 'auto'
        scroll.scrollTo({ top: Math.max(0, scroll.scrollTop + by), behavior })
      } catch {
        /* the position may have disappeared — ignore */
      }
    })
  }, [editor])

  /** A match that is in view already stays where it is, unless the find bar lies over it. */
  const showMatch = useCallback(() => {
    const scroll = scrollRef.current
    if (!editor || !scroll) return
    const area = scroll.getBoundingClientRect()
    const { from, to } = editor.state.selection
    const start = editor.view.coordsAtPos(from)
    const end = editor.view.coordsAtPos(to)
    const bar = scroll.parentElement?.querySelector('.find')?.getBoundingClientRect()
    // Over two lines the match reaches the right edge.
    const right = end.top > start.top + 1 ? area.right : end.right
    const covered = bar && start.top < bar.bottom + 8 && right > bar.left - 8
    if (covered || start.top < area.top + 40 || end.bottom > area.bottom - 40) centerSelection()
  }, [editor, centerSelection])

  /** Show edits as suggestions in the text and go to the first of them. */
  const placeEdits = useCallback(
    (
      from: number,
      to: number,
      edits: GrammarEdit[],
      spaces?: 'extra' | 'all'
    ): PlacedEdits => {
      if (!editor) return { added: 0, missed: 0 }
      const map = buildCharMap(editor, from, to)
      // One character of the text for each place of the map.
      const { found, missed } = locateEdits(map.map((m) => m.ch).join(''), edits)
      if (spaces) {
        const own = found.length
        for (const s of spacesIn(editor, map, spaces === 'all')) {
          // Not beside another edit either: the two would run into one.
          if (found.slice(0, own).some((f) => s.from <= f.to && s.to >= f.from)) continue
          found.push({ ...s, reason: t(s.suggestion ? 'sg.missingSpace' : 'sg.extraSpace') })
        }
      }
      const sids = new Set<string>()
      // Apply right-to-left so positions do not shift.
      for (const l of [...found].sort((a, b) => b.from - a.from)) {
        const start = l.from < map.length ? map[l.from].pos : map[l.from - 1].pos + 1
        const sid = newSid()
        sids.add(sid)
        reasonsRef.current.set(sid, l.reason || t('editor.editReason'))
        applyReplaceSuggestion(editor, start, l.to > l.from ? map[l.to - 1].pos + 1 : start, l.suggestion, sid)
      }
      refreshSuggestions()
      const first = collectSuggestions(editor, reasonsRef.current).find((s) => sids.has(s.sid))
      if (first) {
        scrollToSuggestion(editor, first.sid)
        centerSelection()
      }
      return { added: found.length, missed }
    },
    [editor, refreshSuggestions, centerSelection, t]
  )

  // The editor's current AI request — for user cancellation.
  const aiRequestRef = useRef<string | null>(null)

  /** Proofread a range, or the whole chapter; null when it was cancelled or failed. */
  const proofread = useCallback(
    async (range: { from: number; to: number } | null): Promise<PlacedEdits | null> => {
      if (!editor) return null
      // Another check is running.
      if (aiRequestRef.current) return null
      const docId = loadedDocIdRef.current
      const { from, to } = range ?? { from: 0, to: editor.state.doc.content.size }
      const { text, index } = readMap(buildCharMap(editor, from, to))
      if (!text.trim()) return { added: 0, missed: 0 }
      const requestId = crypto.randomUUID()
      aiRequestRef.current = requestId
      setAiBusy(true)
      setAiProgress(null)
      setAiError(null)
      try {
        // Main has filtered already; this is the last guard.
        const edits = (await window.api.ai.grammar(requestId, text)).filter(isRealEdit).map(({ within, ...e }): GrammarEdit =>
          // Into places of the map: it also has the pending edits.
          within ? { ...e, within: [index[within[0]], index[within[1]] ?? index[index.length - 1]] } : e
        )
        // Cancelled, or the pane shows another chapter by now.
        if (aiRequestRef.current !== requestId || editor.isDestroyed || loadedDocIdRef.current !== docId) return null
        // The text may have become shorter meanwhile.
        const size = editor.state.doc.content.size
        return placeEdits(Math.min(from, size), range ? Math.min(to, size) : size, edits, 'all')
      } catch (err) {
        // A cancelled request is not shown as an error.
        if (aiRequestRef.current === requestId) setAiError(ipcErrorText(err))
        return null
      } finally {
        if (aiRequestRef.current === requestId) {
          aiRequestRef.current = null
          setAiBusy(false)
          setAiProgress(null)
        }
      }
    },
    [editor, placeEdits]
  )

  const runAction = useCallback(async () => {
    if (!editor) return
    const { from, to, empty } = editor.state.selection
    if (empty) {
      setAiError(t('editor.selectFragment'))
      return
    }
    const placed = await proofread({ from, to })
    if (placed?.added === 0) setAiError(t(placed.missed > 0 ? 'editor.matchFailed' : 'editor.noEdits'))
    else if (placed && placed.missed > 0) setAiError(t('act.missed', { n: placed.missed }))
  }, [editor, proofread, t])

  // What the assistant asks of this chapter from the chat.
  const waitingTask = useWaitingTask()
  useEffect(() => {
    if (!editor || !waitingTask) return
    // An earlier text also replaces one that cannot be read.
    if (loadProblem && projectPath && waitingTask.replaceWith && waitingTask.docId === chapterId) {
      const { replaceWith, done } = takeTask(chapterId) ?? {}
      if (!replaceWith || !done) return
      try {
        void writeChapter({ path: projectPath, docId: chapterId, doc: parseContent(editor, replaceWith) }).then(
          () => {
            setLoadTry((n) => n + 1)
            done({ added: 1, missed: 0 })
          },
          () => done(null)
        )
      } catch {
        done(null)
      }
      return
    }
    if (waitingTask.docId !== loadedDocId || loadedDocIdRef.current !== loadedDocId) return
    const task = takeTask(waitingTask.docId)
    if (!task) return
    if (task.replaceWith) {
      try {
        const { state, view } = editor
        const doc = parseContent(editor, task.replaceWith)
        view.dispatch(closeHistory(state.tr.replaceWith(0, state.doc.content.size, doc.content)))
        task.done({ added: 1, missed: 0 })
      } catch {
        task.done(null)
      }
    } else if (task.edits) {
      task.done(placeEdits(0, editor.state.doc.content.size, task.edits, task.spaces ? 'extra' : undefined))
    }
    else void proofread(null).then(task.done)
  }, [editor, waitingTask, loadedDocId, loadProblem, projectPath, chapterId, placeEdits, proofread])

  const cancelAction = useCallback(() => {
    const id = aiRequestRef.current
    if (id) {
      aiRequestRef.current = null
      setAiBusy(false)
      setAiProgress(null)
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
    if (!active) return
    return window.api.editor.onAiAction(() => {
      // Called on the chapter's name: the selection in the text is not what was meant.
      if (document.activeElement?.closest('.editor__doc-title')) return
      void runAction()
    })
  }, [active, runAction])

  const closeFind = useCallback(() => {
    setFindOpen(false)
    setFindInitial(null)
    if (!editor || editor.isDestroyed) return
    editor.commands.clearSearch()
    // Back to the text, at the place that was found; at once, while tiptap's
    // own command would take the cursor from a bar opened again right after.
    editor.view.focus()
  }, [editor])
  useFindKeys({
    active: active && Boolean(projectPath && chapterId),
    open: findOpen,
    onCall: callFind,
    onClose: closeFind,
    text: () => editor?.view.dom
  })

  // The reasons are kept: Undo brings an edit back together with its own.
  const decide = useCallback(
    (accept: boolean, sids: string[] | null) => {
      if (!editor) return
      decideSuggestions(editor, accept, sids)
      refreshSuggestions()
    },
    [editor, refreshSuggestions]
  )
  const onAccept = useCallback((sid: string) => decide(true, [sid]), [decide])
  const onReject = useCallback((sid: string) => decide(false, [sid]), [decide])
  const onAcceptAll = useCallback(() => decide(true, null), [decide])
  const onRejectAll = useCallback(() => decide(false, null), [decide])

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
    settings.firstLineIndent,
    settings.paragraphSpacing,
    loadedDocId,
    // A longer name may take another line.
    docTitle
  ])

  // A chapter that has not been edited since it was opened is on disk as it
  // is, so it reads as saved too.
  const statusLabel =
    status === 'saving'
      ? t('editor.statusSaving')
      : status === 'error'
        ? t('editor.statusError')
        : t('editor.statusSaved')

  const pageStyle = {
    maxWidth: settings.editorWidth * zoom,
    fontFamily: settings.fontFamily,
    fontSize: settings.fontSize * zoom,
    lineHeight: settings.lineHeight,
    '--page-zoom': zoom
  } as CSSProperties

  return (
    <>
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

      {findOpen && (
        <FindBar
          key={findSeq}
          editor={editor}
          docId={loadedDocId}
          scrollRef={scrollRef}
          call={findCall}
          initial={findInitial ?? undefined}
          onNavigate={showMatch}
          onClose={closeFind}
        />
      )}

      <div
        className={`editor__scroll${settings.typewriterMode ? ' is-typewriter' : ''}`}
        ref={scrollRef}
        data-ready={!chapterId || loadedDocId === chapterId || undefined}
      >
        {chapterId ? (
          <div className={pageClass(settings)} style={pageStyle}>
            <DocTitle
              key={chapterId}
              id={chapterId}
              title={docTitle ?? t('editor.document')}
              onLeave={() => editor?.commands.focus('start')}
            />
            {loadProblem && (
              <LoadProblem
                kind={loadProblem}
                onRetry={() => setLoadTry((n) => n + 1)}
                onBackups={() => chapterId && openVersions(chapterId)}
                onStartEmpty={() => {
                  startEmptyRef.current = chapterId
                  setLoadTry((n) => n + 1)
                }}
              />
            )}
            <div hidden={loadProblem !== null}>
              <EditorContent editor={editor} />
            </div>
          </div>
        ) : (
          <div className="editor__hint">{t('editor.pickDocument')}</div>
        )}
      </div>

      <footer className="editor__status">
        <span>{t('editor.words', { n: docCount.words })}</span>
        <span>{t('editor.chars', { n: docCount.chars })}</span>
        {!split && (
          <span className="editor__status-project">{t('editor.projectWords', { n: projectCount.words })}</span>
        )}
        {!loadProblem && <span className={`editor__status-save is-${status === 'error' ? 'error' : status === 'saving' ? 'saving' : 'saved'}`}>
          {status !== 'saving' && status !== 'error' && <UiIcon name="check" size={12} />}
          {statusLabel}
        </span>}
        <button
          type="button"
          className="editor__status-btn editor__status-zoom"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => pageZoom.to(1)}
          title={t('editor.zoomTitle')}
        >
          {Math.round(zoom * 100)}%
        </button>
        {last && (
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
        )}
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
    </>
  )
}
