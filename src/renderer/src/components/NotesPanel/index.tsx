import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { EditorContent, useEditor, useEditorState, type Editor as TipTapEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Placeholder } from '@tiptap/extensions'
import { DEFAULT_PROJECT_SETTINGS } from '@shared/project-types'
import { useProject } from '@renderer/store'
import { findNodeTitle } from '@renderer/lib/tree'
import { registerFlusher } from '@renderer/lib/flush-registry'
import { notesFailing, notesUnsaved, onNoteWritten, readNote, writeNote } from '@renderer/lib/note-io'
import { useT, tGlobal } from '@renderer/lib/i18n'
import { NumberField, FONT_PX_PRESETS } from '@renderer/components/common/NumberField'
import { Icon, type IconName } from '../Editor/Icons'
import { clipboardFragment } from '../Editor/clipboard-fragment'
import { sliceToPlainText } from '../Editor/plain-text-clipboard'
import { FontSize } from './font-size'
import { resetEditorContent } from '@renderer/lib/editor-reset'
import { TabIndent } from '@renderer/components/Editor/tab-indent'
import './notes.css'

const notesExtensions = [
  // Underline is part of StarterKit since v3. Link, list keymap and the
  // trailing node are new there too; notes never had them.
  // pre-wrap in the saved html: tabs and runs of spaces survive it being
  // read back (and show as typed).
  StarterKit.configure({
    heading: { levels: [2, 3], HTMLAttributes: { style: 'white-space: pre-wrap' } },
    paragraph: { HTMLAttributes: { style: 'white-space: pre-wrap' } },
    blockquote: { HTMLAttributes: { style: 'white-space: pre-wrap' } },
    horizontalRule: false,
    link: false,
    listKeymap: false,
    trailingNode: false
  }),
  FontSize,
  // Tab types a tab, as in the chapters (it used to move the focus away).
  TabIndent,
  Placeholder.configure({ placeholder: () => tGlobal('notes.placeholder') })
]

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/**
 * Notes are stored as HTML. A string without an opening tag is treated as
 * plain text (the older format) — each of its lines is wrapped in a paragraph.
 */
function noteToHtml(raw: string): string {
  if (!raw) return ''
  if (raw.trimStart().startsWith('<')) return raw
  return raw
    .split(/\r?\n/)
    .map((line) => (line.trim() ? `<p>${escapeHtml(line)}</p>` : '<p></p>'))
    .join('')
}

/** Notes for the current chapter. Autosaved to notes/<id>.json. */
export function NotesPanel(): JSX.Element {
  const t = useT()
  const { projectPath, manifest, activeDocId, updateSettings } = useProject()
  const notesFontSize = manifest?.settings.notesFontSize ?? DEFAULT_PROJECT_SETTINGS.notesFontSize
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [unreadable, setUnreadable] = useState(false)
  const [fontSizeOpen, setFontSizeOpen] = useState(false)
  const [selFontSizeOpen, setSelFontSizeOpen] = useState(false)
  const fontSizeRef = useRef<HTMLDivElement>(null)
  const selFontSizeRef = useRef<HTMLDivElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const ctxRef = useRef<{ path: string; id: string } | null>(null)
  const pendingRef = useRef<{ path: string; id: string; html: string } | null>(null)
  const onUpdateRef = useRef<(editor: TipTapEditor) => void>(() => undefined)

  const title = useMemo(
    () => (manifest && activeDocId ? findNodeTitle(manifest.tree, activeDocId) : null),
    [manifest, activeDocId]
  )

  // Write the accumulated (pending) note immediately.
  const flush = useCallback(async (): Promise<void> => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    const p = pendingRef.current
    pendingRef.current = null
    if (!p) return
    // A failed write is kept and retried by note-io.
    await writeNote(p.path, p.id, p.html).catch(() => undefined)
  }, [])

  useEffect(
    () =>
      onNoteWritten(() => {
        if (notesFailing()) setStatus('error')
        else if (!notesUnsaved() && !pendingRef.current) setStatus('saved')
      }),
    []
  )

  const editor = useEditor({
    extensions: notesExtensions,
    content: '',
    editorProps: {
      attributes: { class: 'notes__prose', spellcheck: 'true' },
      transformPastedHTML: clipboardFragment,
      clipboardTextSerializer: sliceToPlainText
    },
    onUpdate: ({ editor }) => onUpdateRef.current(editor)
  })

  // Selection state for the per-selection font-size control.
  const selectionState = useEditorState({
    editor,
    selector: (ctx) => ({
      hasSelection: !!ctx.editor && !ctx.editor.state.selection.empty,
      fontSize: (ctx.editor?.getAttributes('textStyle').fontSize as string | undefined) ?? null
    })
  })
  const hasSelection = selectionState?.hasSelection ?? false
  const selectionFontSize = selectionState?.fontSize ?? null

  // Capture the chapter and HTML at edit time: switching chapters before the
  // timer fires will not write the text into another chapter's note.
  onUpdateRef.current = (ed: TipTapEditor) => {
    const ctx = ctxRef.current
    if (!ctx) return
    pendingRef.current = { path: ctx.path, id: ctx.id, html: ed.getHTML() }
    setStatus('saving')
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => flush(), 500)
  }

  // Chapter switch: save what is pending, then load the new chapter's note.
  useEffect(() => {
    if (!editor) return
    void flush()
    if (!projectPath || !activeDocId) {
      ctxRef.current = null
      resetEditorContent(editor, '')
      return
    }
    let cancelled = false
    setStatus('idle')
    ctxRef.current = null
    readNote(projectPath, activeDocId)
      .then((raw) => {
        if (cancelled) return
        resetEditorContent(editor, noteToHtml(raw))
        editor.setEditable(true, false)
        setUnreadable(false)
        ctxRef.current = { path: projectPath, id: activeDocId }
      })
      .catch(() => {
        if (cancelled) return
        // Not shown as an empty note: the first key would write over the file.
        resetEditorContent(editor, '')
        editor.setEditable(false, false)
        setUnreadable(true)
      })
    return () => {
      cancelled = true
    }
  }, [editor, projectPath, activeDocId, flush])

  // Save pending changes on unmount.
  useEffect(
    () => () => {
      void flush()
    },
    [flush]
  )

  // Register in the shared registry: flushed before window close and backup restore.
  useEffect(() => registerFlusher(flush), [flush])

  // Close the font-size popovers on outside click / Escape.
  useEffect(() => {
    if (!fontSizeOpen && !selFontSizeOpen) return
    const onDown = (e: MouseEvent): void => {
      // The button of the open one closes it itself.
      if ((e.target as Element).closest('.notes__fontsize-btn[aria-expanded=true]')) return
      if (fontSizeRef.current && !fontSizeRef.current.contains(e.target as Node)) {
        setFontSizeOpen(false)
      }
      if (selFontSizeRef.current && !selFontSizeRef.current.contains(e.target as Node)) {
        setSelFontSizeOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setFontSizeOpen(false)
        setSelFontSizeOpen(false)
      }
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [fontSizeOpen, selFontSizeOpen])

  // A selection collapsing (e.g. click elsewhere) closes the per-selection popover.
  useEffect(() => {
    if (!hasSelection) setSelFontSizeOpen(false)
  }, [hasSelection])

  if (!projectPath || !activeDocId) {
    return (
      <div className="notes notes--empty">{t('notes.pickChapter')}</div>
    )
  }

  const tb = (name: IconName, label: string, cmd: () => void, active?: boolean): JSX.Element => (
    <button
      type="button"
      className={`notes__tb-btn${active ? ' is-active' : ''}`}
      title={label}
      disabled={!editor}
      onMouseDown={(e) => e.preventDefault()}
      onClick={cmd}
    >
      <Icon name={name} />
    </button>
  )

  const chain = (): ReturnType<TipTapEditor['chain']> | null =>
    editor ? editor.chain().focus() : null

  return (
    <div className="notes">
      <div className="notes__head">
        <span className="notes__title">{t('notes.title', { title: title ?? t('notes.chapter') })}</span>
        <span className="notes__status">
          {status === 'saving'
            ? t('editor.statusSaving')
            : status === 'saved'
              ? t('editor.statusSaved')
              : status === 'error'
                ? t('editor.statusError')
                : ''}
        </span>
      </div>

      <div className="notes__toolbar">
        {tb('bold', t('fmt.bold'), () => chain()?.toggleBold().run(), editor?.isActive('bold'))}
        {tb('italic', t('fmt.italic'), () => chain()?.toggleItalic().run(), editor?.isActive('italic'))}
        {tb('underline', t('fmt.underline'), () => chain()?.toggleUnderline().run(), editor?.isActive('underline'))}
        {tb('strike', t('fmt.strike'), () => chain()?.toggleStrike().run(), editor?.isActive('strike'))}
        <span className="notes__tb-sep" />
        {tb('listBullet', t('fmt.bulletList'), () => chain()?.toggleBulletList().run(), editor?.isActive('bulletList'))}
        {tb('listOrdered', t('fmt.orderedList'), () => chain()?.toggleOrderedList().run(), editor?.isActive('orderedList'))}
        {tb('quote', t('fmt.quote'), () => chain()?.toggleBlockquote().run(), editor?.isActive('blockquote'))}

        <div className="notes__sizes">
          <button
            type="button"
            className={`notes__fontsize-btn${fontSizeOpen ? ' is-active' : ''}`}
            aria-expanded={fontSizeOpen}
            title={t('notes.fontSizeAllTooltip')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setFontSizeOpen((v) => !v)}
          >
            {t('notes.fontSizeBtn')}
          </button>

          {fontSizeOpen && (
            <div className="notes__fontsize-pop" ref={fontSizeRef}>
              <NumberField
                presets={FONT_PX_PRESETS}
                value={notesFontSize}
                min={10}
                max={32}
                suffix="px"
                onCommit={(v) => updateSettings({ notesFontSize: v })}
              />
            </div>
          )}

          <button
            type="button"
            className={`notes__fontsize-btn${selFontSizeOpen ? ' is-active' : ''}`}
            aria-expanded={selFontSizeOpen}
            title={t('notes.selectionFontSizeTooltip')}
            disabled={!hasSelection}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setSelFontSizeOpen((v) => !v)}
          >
            {t('notes.selectionFontSizeBtn')}
          </button>

          {selFontSizeOpen && (
            <div className="notes__fontsize-pop" ref={selFontSizeRef}>
              <NumberField
                presets={FONT_PX_PRESETS}
                value={selectionFontSize ? parseInt(selectionFontSize, 10) : notesFontSize}
                min={10}
                max={72}
                suffix="px"
                onCommit={(v) => editor?.chain().focus().setFontSize(`${v}px`).run()}
              />
              {selectionFontSize && (
                <button
                  type="button"
                  className="settings__minor-btn"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => editor?.chain().focus().unsetFontSize().run()}
                >
                  {t('notes.resetFontSize')}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="notes__editor" style={{ '--notes-font-size': `${notesFontSize}px` } as CSSProperties}>
        {unreadable && <p className="notes__problem">{t('notes.unreadable')}</p>}
        <EditorContent editor={editor} hidden={unreadable} />
      </div>
    </div>
  )
}
