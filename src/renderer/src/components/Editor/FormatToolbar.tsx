import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Editor } from '@tiptap/react'
import { HighlightButton } from './HighlightButton'
import { Icon, type IconName } from './Icons'
import { alignSelectedPicture, pickPictures, selectedPicture, type PictureAlign } from './image'
import { useUi } from '@renderer/store'
import { useT } from '@renderer/lib/i18n'
import { Icon as UiIcon } from '@renderer/components/common/Icon'
import { CenterTabs } from '@renderer/components/Layout/CenterTabs'

const MARKS = ['bold', 'italic', 'underline', 'strike', 'code', 'highlight', 'link', 'superscript', 'subscript']
const BLOCKS = ['paragraph', 'bulletList', 'orderedList', 'taskList', 'blockquote', 'codeBlock']
const ALIGNS = ['left', 'center', 'right', 'justify']

/** Toolbar groups left to right, and the order they give way when space runs out. */
const FMT_GROUP_ORDER = ['history', 'style', 'blocks', 'marks', 'script', 'align']
const FMT_HIDE_ORDER = ['align', 'script', 'blocks', 'history', 'style', 'marks']
/** Width reserved for the "⋯" button, and the minimum gap before "View". */
const FMT_MORE_WIDTH = 30
/** Space between neighbours on the bar, and a rule with its margins (CSS). */
const FMT_GAP = 2
const FMT_SEP_WIDTH = 13
const FMT_SPACER_MIN = 6

/** Everything the toolbar shows as active, as one comparable string. */
function toolbarStateKey(ed: Editor): string {
  const flags: boolean[] = [
    ...MARKS.map((m) => ed.isActive(m)),
    ...BLOCKS.map((b) => ed.isActive(b)),
    ...[1, 2, 3].map((level) => ed.isActive('heading', { level })),
    ...ALIGNS.map((a) => ed.isActive({ textAlign: a }))
  ]
  return flags.map((f) => (f ? '1' : '0')).join('')
}

/**
 * Re-render the toolbar when its active marks/blocks change.
 *
 * Each isActive() walks the whole selected range, and the toolbar asks ~26 of
 * them. Running that synchronously on every transaction made drag-selecting
 * long passages stutter, so the check is coalesced to one per frame and
 * postponed while the mouse button is held (a drag selection), then done once
 * on release.
 */
function useToolbarState(editor: Editor | null): void {
  const [, setKey] = useState('')
  useEffect(() => {
    if (!editor) return
    let frame = 0
    let pointerDown = false
    const recompute = (): void => {
      frame = 0
      if (!editor.isDestroyed) setKey(toolbarStateKey(editor))
    }
    const schedule = (): void => {
      if (pointerDown || frame) return
      frame = requestAnimationFrame(recompute)
    }
    const onDown = (e: MouseEvent): void => {
      if (e.button === 0) pointerDown = true
    }
    const onUp = (): void => {
      if (!pointerDown) return
      pointerDown = false
      schedule()
    }
    editor.on('transaction', schedule)
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('mouseup', onUp, true)
    window.addEventListener('blur', onUp)
    recompute()
    return () => {
      editor.off('transaction', schedule)
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('mouseup', onUp, true)
      window.removeEventListener('blur', onUp)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [editor])
}

interface FormatToolbarProps {
  editor: Editor | null
  onToggleAppearance: () => void
  appearanceOpen: boolean
}

export function FormatToolbar({
  editor,
  onToggleAppearance,
  appearanceOpen
}: FormatToolbarProps): JSX.Element {
  const t = useT()
  const { focusMode } = useUi()
  // Re-render only when the active marks/blocks change, not on every keystroke.
  useToolbarState(editor)
  const disabled = !editor
  const [styleOpen, setStyleOpen] = useState(false)
  const [menuPos, setMenuPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 })
  const styleRef = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)

  const [linkOpen, setLinkOpen] = useState(false)
  const [linkValue, setLinkValue] = useState('')
  const [linkPos, setLinkPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 })
  const linkBtnRef = useRef<HTMLButtonElement>(null)

  // Overflow: groups that do not fit go into the "⋯" menu.
  const barRef = useRef<HTMLDivElement>(null)
  const viewBtnRef = useRef<HTMLButtonElement>(null)
  const moreRef = useRef<HTMLDivElement>(null)
  const moreBtnRef = useRef<HTMLButtonElement>(null)
  const groupWidths = useRef<Record<string, number>>({})
  const [hidden, setHidden] = useState<string[]>([])
  const [moreOpen, setMoreOpen] = useState(false)
  const [morePos, setMorePos] = useState<{ right: number; top: number }>({ right: 0, top: 0 })

  useLayoutEffect(() => {
    const bar = barRef.current
    if (!bar) return
    const fit = (): void => {
      // Remember the width of every group on screen, without its rule: the
      // first one shown has none. Hidden groups keep the width they had when
      // last shown (button sizes do not change).
      bar.querySelectorAll<HTMLElement>('.fmt__group').forEach((el) => {
        const key = el.dataset.group
        if (!key) return
        const rule = el.querySelector('.fmt__sep') ? FMT_SEP_WIDTH : 0
        groupWidths.current[key] = el.offsetWidth - rule
      })
      const style = getComputedStyle(bar)
      const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
      const tabs = bar.querySelector<HTMLElement>('.center-tabs')?.offsetWidth ?? 0
      const view = viewBtnRef.current?.offsetWidth ?? 0
      const room = bar.clientWidth - padding
      // What the bar takes with these groups moved into the menu.
      const width = (away: string[]): number => {
        const on = FMT_GROUP_ORDER.filter((k) => !away.includes(k))
        const parts = [FMT_SPACER_MIN, view, ...on.map((k) => groupWidths.current[k] ?? 0)]
        if (tabs > 0) parts.push(tabs)
        if (away.length > 0) parts.push(FMT_MORE_WIDTH)
        const rules = Math.max(0, on.length - 1) * FMT_SEP_WIDTH
        return parts.reduce((sum, w) => sum + w, 0) + (parts.length - 1) * FMT_GAP + rules
      }
      const next: string[] = []
      for (const key of FMT_HIDE_ORDER) {
        if (width(next) <= room) break
        next.push(key)
      }
      setHidden((prev) => (prev.join() === next.join() ? prev : next))
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(bar)
    return () => ro.disconnect()
    // The tabs go away in focus mode; words change their width with the language.
  }, [t, focusMode])

  useEffect(() => {
    if (!moreOpen) return
    const onDown = (e: MouseEvent): void => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setMoreOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [moreOpen])

  // The menu closes by itself once everything fits again.
  useEffect(() => {
    if (hidden.length === 0) setMoreOpen(false)
  }, [hidden])

  const toggleMore = (): void => {
    if (moreOpen) {
      setMoreOpen(false)
      return
    }
    const rect = moreBtnRef.current?.getBoundingClientRect()
    if (rect) setMorePos({ right: window.innerWidth - rect.right, top: rect.bottom + 4 })
    setMoreOpen(true)
  }

  useEffect(() => {
    if (!styleOpen) return
    const onDown = (e: MouseEvent): void => {
      if (styleRef.current && !styleRef.current.contains(e.target as Node)) setStyleOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setStyleOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [styleOpen])

  const toggleStyleMenu = (): void => {
    if (styleOpen) {
      setStyleOpen(false)
      return
    }
    const rect = toggleRef.current?.getBoundingClientRect()
    if (rect) setMenuPos({ left: rect.left, top: rect.bottom + 4 })
    setStyleOpen(true)
  }

  const chain = (): ReturnType<Editor['chain']> | null => (editor ? editor.chain().focus() : null)

  const btn = (
    content: ReactNode,
    title: string,
    onClick: () => void,
    active = false
  ): JSX.Element => (
    <button
      type="button"
      className={`fmt__btn${active ? ' is-active' : ''}`}
      title={title}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {content}
    </button>
  )

  const iconBtn = (
    name: IconName,
    title: string,
    onClick: () => void,
    active = false
  ): JSX.Element => btn(<Icon name={name} />, title, onClick, active)

  // Alignment applies to a selected picture as well as to paragraphs.
  const align = (a: PictureAlign): void => {
    if (editor && alignSelectedPicture(editor, a)) return
    chain()?.setTextAlign(a).run()
  }
  const isAligned = (a: PictureAlign): boolean => {
    if (!editor) return false
    const picture = selectedPicture(editor.state)
    if (picture) return (picture.node.attrs.align ?? 'center') === a
    return editor.isActive({ textAlign: a })
  }

  const openLink = (): void => {
    if (!editor) return
    const prev = (editor.getAttributes('link').href as string | undefined) ?? ''
    setLinkValue(prev || 'https://')
    const rect = linkBtnRef.current?.getBoundingClientRect()
    if (rect) setLinkPos({ left: rect.left, top: rect.bottom + 4 })
    // From the "⋯" menu: the link box takes its place.
    setMoreOpen(false)
    setLinkOpen(true)
  }

  const applyLink = (): void => {
    if (!editor) {
      setLinkOpen(false)
      return
    }
    const url = linkValue.trim()
    if (url === '') editor.chain().focus().unsetLink().run()
    else editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run()
    setLinkOpen(false)
  }

  const styleLabel = (): string => {
    if (editor?.isActive('heading', { level: 1 })) return t('fmt.heading1')
    if (editor?.isActive('heading', { level: 2 })) return t('fmt.heading2')
    if (editor?.isActive('heading', { level: 3 })) return t('fmt.heading3')
    return t('fmt.paragraph')
  }

  const styleItem = (label: string, onClick: () => void, active: boolean): JSX.Element => (
    <button
      type="button"
      className={`fmt__menu-item${active ? ' is-active' : ''}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        onClick()
        setStyleOpen(false)
      }}
    >
      {label}
    </button>
  )

  // Button groups, in display order. The toolbar never scrolls: groups that
  // do not fit are moved, whole, into the "⋯" menu, the least used first.
  const groups: Array<{ key: string; content: JSX.Element }> = [
    {
      key: 'history',
      content: (
        <>
          {iconBtn('undo', t('fmt.undo'), () => chain()?.undo().run())}
          {iconBtn('redo', t('fmt.redo'), () => chain()?.redo().run())}
        </>
      )
    },
    {
      key: 'style',
      content: (
        <div className="fmt__dropdown" ref={styleRef}>
          <button
            ref={toggleRef}
            type="button"
            className={`fmt__btn fmt__btn--wide${styleOpen ? ' is-active' : ''}`}
            aria-expanded={styleOpen}
            title={t('fmt.paragraphStyle')}
            disabled={disabled}
            onClick={toggleStyleMenu}
          >
            {/* As wide as the longest name: the bar stays still as the caret moves. */}
            <span className="fmt__style">
              {[t('fmt.paragraph'), t('fmt.heading1'), t('fmt.heading2'), t('fmt.heading3')].map((name) => (
                <span key={name} data-name={name} aria-hidden="true" />
              ))}
              <span className="is-shown">{styleLabel()}</span>
            </span>
            <UiIcon name="chevronDown" size={12} className="fmt__caret" />
          </button>
          {styleOpen && editor && (
            <div className="fmt__menu" style={{ left: menuPos.left, top: menuPos.top }}>
              {styleItem(
                t('fmt.paragraph'),
                () => editor.chain().focus().setParagraph().run(),
                editor.isActive('paragraph')
              )}
              {styleItem(
                t('fmt.heading1'),
                () => editor.chain().focus().toggleHeading({ level: 1 }).run(),
                editor.isActive('heading', { level: 1 })
              )}
              {styleItem(
                t('fmt.heading2'),
                () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
                editor.isActive('heading', { level: 2 })
              )}
              {styleItem(
                t('fmt.heading3'),
                () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
                editor.isActive('heading', { level: 3 })
              )}
            </div>
          )}
        </div>
      )
    },
    {
      key: 'blocks',
      content: (
        <>
          {iconBtn('listBullet', t('fmt.bulletList'), () => chain()?.toggleBulletList().run(), editor?.isActive('bulletList'))}
          {iconBtn('listOrdered', t('fmt.orderedList'), () => chain()?.toggleOrderedList().run(), editor?.isActive('orderedList'))}
          {iconBtn('listTask', t('fmt.taskList'), () => chain()?.toggleTaskList().run(), editor?.isActive('taskList'))}
          {iconBtn('quote', t('fmt.quote'), () => chain()?.toggleBlockquote().run(), editor?.isActive('blockquote'))}
          {iconBtn('codeBlock', t('fmt.codeBlock'), () => chain()?.toggleCodeBlock().run(), editor?.isActive('codeBlock'))}
          {iconBtn('sceneBreak', t('fmt.sceneBreak'), () => chain()?.setHorizontalRule().run())}
          {iconBtn('image', t('fmt.image'), () => editor && pickPictures(editor))}
        </>
      )
    },
    {
      key: 'marks',
      content: (
        <>
          {iconBtn('bold', t('fmt.bold'), () => chain()?.toggleBold().run(), editor?.isActive('bold'))}
          {iconBtn('italic', t('fmt.italic'), () => chain()?.toggleItalic().run(), editor?.isActive('italic'))}
          {iconBtn('underline', t('fmt.underline'), () => chain()?.toggleUnderline().run(), editor?.isActive('underline'))}
          {iconBtn('strike', t('fmt.strike'), () => chain()?.toggleStrike().run(), editor?.isActive('strike'))}
          {iconBtn('code', t('fmt.code'), () => chain()?.toggleCode().run(), editor?.isActive('code'))}
          <HighlightButton editor={editor} />
          <button
            ref={linkBtnRef}
            type="button"
            className={`fmt__btn${editor?.isActive('link') ? ' is-active' : ''}`}
            title={t('fmt.link')}
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={openLink}
          >
            <Icon name="link" />
          </button>
        </>
      )
    },
    {
      key: 'script',
      content: (
        <>
          {btn(<span>x²</span>, t('fmt.superscript'), () => chain()?.toggleSuperscript().run(), editor?.isActive('superscript'))}
          {btn(<span>x₂</span>, t('fmt.subscript'), () => chain()?.toggleSubscript().run(), editor?.isActive('subscript'))}
        </>
      )
    },
    {
      key: 'align',
      content: (
        <>
          {iconBtn('alignLeft', t('fmt.alignLeft'), () => align('left'), isAligned('left'))}
          {iconBtn('alignCenter', t('fmt.alignCenter'), () => align('center'), isAligned('center'))}
          {iconBtn('alignRight', t('fmt.alignRight'), () => align('right'), isAligned('right'))}
          {iconBtn('alignJustify', t('fmt.alignJustify'), () => chain()?.setTextAlign('justify').run(), editor?.isActive({ textAlign: 'justify' }))}
        </>
      )
    }
  ]
  const shown = groups.filter((g) => !hidden.includes(g.key))
  const overflow = groups.filter((g) => hidden.includes(g.key))

  return (
    <div className="fmt" ref={barRef}>
      <CenterTabs />
      {shown.map((g, i) => (
        <div key={g.key} className="fmt__group" data-group={g.key}>
          {i > 0 && <span className="fmt__sep" />}
          {g.content}
        </div>
      ))}

      <span className="fmt__spacer" />

      {overflow.length > 0 && (
        <div className="fmt__dropdown" ref={moreRef}>
          <button
            ref={moreBtnRef}
            type="button"
            className={`fmt__btn${moreOpen ? ' is-active' : ''}`}
            aria-expanded={moreOpen}
            title={t('fmt.more')}
            aria-label={t('fmt.more')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={toggleMore}
          >
            <UiIcon name="more" size={16} />
          </button>
          {moreOpen && (
            <div className="fmt__overflow" style={{ right: morePos.right, top: morePos.top }}>
              {overflow.map((g) => (
                <div key={g.key} className="fmt__overflow-group">
                  {g.content}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <button
        ref={viewBtnRef}
        type="button"
        className={`fmt__btn fmt__btn--wide fmt__view${appearanceOpen ? ' is-active' : ''}`}
        aria-expanded={appearanceOpen}
        title={t('fmt.viewTitle')}
        disabled={disabled}
        onClick={onToggleAppearance}
      >
        {t('fmt.view')}
        <UiIcon name="chevronDown" size={12} className="fmt__caret" />
      </button>

      {linkOpen && (
        <>
          <div className="fmt__link-backdrop" onMouseDown={() => setLinkOpen(false)} />
          <div className="fmt__link" style={{ left: linkPos.left, top: linkPos.top }}>
            <input
              autoFocus
              className="fmt__link-input"
              value={linkValue}
              onChange={(e) => setLinkValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyLink()
                else if (e.key === 'Escape') setLinkOpen(false)
              }}
              placeholder="https://…"
            />
            <button type="button" className="fmt__link-apply" onClick={applyLink}>
              {t('common.ok')}
            </button>
            {editor?.isActive('link') && (
              <button
                type="button"
                className="fmt__link-remove"
                onClick={() => {
                  editor.chain().focus().unsetLink().run()
                  setLinkOpen(false)
                }}
              >
                {t('fmt.linkRemove')}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
