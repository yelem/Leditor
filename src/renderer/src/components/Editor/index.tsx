import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Editor as TipTapEditor } from '@tiptap/react'
import { useProject, useSettings, useUi } from '@renderer/store'
import { MAX_PANES, opensBeside } from '@renderer/store/panes'
import { DEFAULT_PROJECT_SETTINGS } from '@shared/project-types'
import { findNodeTitle } from '@renderer/lib/tree'
import { CHAPTER_DRAG } from '@renderer/lib/chapter-drag'
import { useT } from '@renderer/lib/i18n'
import { useDrag } from '@renderer/components/Layout/useDrag'
import { Icon } from '@renderer/components/common/Icon'
import { setTypographyConfig } from './typography'
import { FormatToolbar } from './FormatToolbar'
import { AppearancePopover } from './AppearancePopover'
import { EditorPane } from './EditorPane'
import { clampZoom } from './use-zoom'
import './editor.css'

/** How a pane is shown: its zoom, and its share of the width. */
interface PaneView {
  zoom: number
  size: number
}

const NEW_VIEW: PaneView = { zoom: 1, size: 1 }
/** A pane is not made narrower than this by dragging a divider, px (as in CSS). */
const MIN_PANE_WIDTH = 200

const viewsKey = (projectPath: string): string => `book-editor.paneViews:${projectPath}`

function loadViews(projectPath: string | null): Record<string, PaneView> {
  const views: Record<string, PaneView> = {}
  if (!projectPath) return views
  try {
    const raw = JSON.parse(localStorage.getItem(viewsKey(projectPath)) ?? '{}') as Record<string, Partial<PaneView>>
    for (const [id, v] of Object.entries(raw ?? {})) {
      views[id] = {
        zoom: Number.isFinite(v?.zoom) ? clampZoom(v.zoom as number) : 1,
        size: Number.isFinite(v?.size) && (v.size as number) > 0 ? (v.size as number) : 1
      }
    }
  } catch {
    /* unreadable: every pane as new */
  }
  return views
}

interface Drop {
  paneId: string
  /** `here`: takes the pane instead of opening next to it. */
  at: 'before' | 'after' | 'here'
}

/**
 * The text of the book: a toolbar over the open chapters. Usually one; a
 * chapter dragged here from the tree opens side by side with it.
 */
export function Editor(): JSX.Element {
  const t = useT()
  const {
    projectPath,
    manifest,
    layout,
    activatePane,
    closeEditorPane,
    openBesidePane,
    updateSettings,
    returnCanvasId,
    openCanvas,
    forgetReturnCanvas,
    createProject,
    openProject
  } = useProject()
  const { openImport, openDialog } = useUi()
  const { settings: globalSettings } = useSettings()
  const settings = manifest?.settings ?? DEFAULT_PROJECT_SETTINGS
  const { panes, activeId } = layout
  const split = panes.length > 1

  const [appearanceOpen, setAppearanceOpen] = useState(false)
  const [editors, setEditors] = useState<Record<string, TipTapEditor | null>>({})
  const onEditor = useCallback((id: string, editor: TipTapEditor | null) => {
    setEditors((all) => (all[id] === editor ? all : { ...all, [id]: editor }))
  }, [])

  // Apply smart-typography settings to the editor input rules.
  useEffect(
    () => setTypographyConfig(globalSettings.typography, globalSettings.language),
    [globalSettings.typography, globalSettings.language]
  )

  // --- Zoom and widths ---
  // The stored views of this project, until something changes. Not copied into
  // the state while rendering: an update queued then could bring back the old one.
  const stored = useMemo(() => ({ views: loadViews(projectPath) }), [projectPath])
  const [changed, setChanged] = useState({ of: stored, views: stored.views })
  const views = changed.of === stored ? changed.views : stored.views
  const setViews = useCallback(
    (change: (all: Record<string, PaneView>) => Record<string, PaneView>) =>
      setChanged((c) => {
        const all = c.of === stored ? c.views : stored.views
        const next = change(all)
        return next === all ? c : { of: stored, views: next }
      }),
    [stored]
  )
  const viewOf = (id: string): PaneView => views[id] ?? NEW_VIEW
  // Shares of the whole: below 1 in all, flex-grow would leave a part empty.
  const total = panes.reduce((n, p) => n + viewOf(p.id).size, 0)
  const patchViews = useCallback((patch: Record<string, Partial<PaneView>>) => {
    setViews((all) => {
      const next = { ...all }
      for (const [id, v] of Object.entries(patch)) next[id] = { ...(all[id] ?? NEW_VIEW), ...v }
      return next
    })
  }, [setViews])
  // A closed pane is forgotten: the next one to open starts afresh.
  const open = panes.map((p) => p.id).join()
  useLayoutEffect(() => {
    setViews((all) => {
      const kept = Object.entries(all).filter(([id]) => open.split(',').includes(id))
      return kept.length === Object.keys(all).length ? all : Object.fromEntries(kept)
    })
  }, [open, setViews])
  useEffect(() => {
    if (projectPath) localStorage.setItem(viewsKey(projectPath), JSON.stringify(views))
  }, [projectPath, views])

  // --- A chapter dragged over the text ---
  const paneEls = useRef(new Map<string, HTMLElement>())
  const [drop, setDrop] = useState<Drop | null>(null)
  /** The open chapter being dragged by its header. */
  const [dragged, setDragged] = useState<string | null>(null)

  const dropAt = (x: number): Drop | null => {
    for (const p of panes) {
      const r = paneEls.current.get(p.id)?.getBoundingClientRect()
      if (!r || x < r.left || x > r.right) continue
      if (p.docId !== null && p.docId === dragged) return null
      const beside = dragged ? opensBeside(layout, dragged) : panes.length < MAX_PANES && panes[0].docId !== null
      if (!beside) return { paneId: p.id, at: 'here' }
      return { paneId: p.id, at: x < r.left + r.width / 2 ? 'before' : 'after' }
    }
    return null
  }
  const isChapter = (e: React.DragEvent): boolean => e.dataTransfer.types.includes(CHAPTER_DRAG)
  // Taken before the text under the pointer sees it: a chapter is not pasted.
  const onDragOver = (e: React.DragEvent): void => {
    if (!isChapter(e)) return
    e.stopPropagation()
    const next = dropAt(e.clientX)
    if (next) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
    }
    if (next?.paneId !== drop?.paneId || next?.at !== drop?.at) setDrop(next)
  }
  const onDrop = (e: React.DragEvent): void => {
    if (!isChapter(e)) return
    e.stopPropagation()
    e.preventDefault()
    const target = dropAt(e.clientX)
    const docId = e.dataTransfer.getData(CHAPTER_DRAG)
    setDrop(null)
    setDragged(null)
    if (target && docId) openBesidePane(docId, target.paneId, target.at === 'before' ? 'before' : 'after')
  }

  // With no room for all the panes they scroll: the active one is brought in.
  useEffect(() => {
    paneEls.current.get(activeId)?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [activeId, open])

  // One order in the DOM whatever the order on screen: an element that is moved
  // in the DOM loses its scroll offset.
  const inDom = useMemo(() => [...panes].sort((a, b) => a.id.localeCompare(b.id)), [panes])

  if (!projectPath) {
    return (
      <div className="editor editor--empty">
        <p>{t('editor.emptyProject')}</p>
        <div className="editor__start">
          <button type="button" className="btn btn--primary" onClick={() => void createProject()}>
            {t('toolbar.create')}
          </button>
          <button type="button" className="btn" onClick={() => void openProject()}>
            {t('toolbar.open')}
          </button>
          <button type="button" className="btn" onClick={() => openImport()}>
            {t('toolbar.import')}
          </button>
        </div>
        <button type="button" className="editor__recover" onClick={() => openDialog('recover')}>
          {t('recover.button')}
        </button>
      </div>
    )
  }

  const resize = (at: number, dx: number): void => {
    const [left, right] = [panes[at - 1].id, panes[at].id]
    const a = paneEls.current.get(left)?.offsetWidth ?? 0
    const both = a + (paneEls.current.get(right)?.offsetWidth ?? 0)
    if (both < MIN_PANE_WIDTH * 2) return
    const width = Math.min(both - MIN_PANE_WIDTH, Math.max(MIN_PANE_WIDTH, a + dx))
    const size = viewOf(left).size + viewOf(right).size
    patchViews({ [left]: { size: (size * width) / both }, [right]: { size: size * (1 - width / both) } })
  }

  return (
    <div className="editor">
      <div className="editor__toolbar-wrap">
        <FormatToolbar
          editor={editors[activeId] ?? null}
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
            <Icon name="arrowLeft" size={14} />
            {t('canvas.back', { name: findNodeTitle(manifest?.tree ?? [], returnCanvasId) ?? '' })}
          </button>
          <button type="button" className="editor__return-close" onClick={forgetReturnCanvas} aria-label={t('common.close')}>
            <Icon name="x" size={13} />
          </button>
        </div>
      )}

      <div
        className={`editor__panes${split ? ' is-split' : ''}`}
        onDragOverCapture={onDragOver}
        onDropCapture={onDrop}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null)
        }}
      >
        {inDom.map((pane) => {
          const at = panes.indexOf(pane)
          const active = pane.id === activeId
          const title = (pane.docId && findNodeTitle(manifest?.tree ?? [], pane.docId)) || t('editor.document')
          return (
            <section
              key={pane.id}
              className={`editor__pane${active ? ' is-active' : ''}`}
              style={{ order: at, flexGrow: (viewOf(pane.id).size / total) * 100 }}
              aria-label={split ? title : undefined}
              ref={(el) => {
                if (el) paneEls.current.set(pane.id, el)
                else paneEls.current.delete(pane.id)
              }}
              onMouseDownCapture={(e) => {
                // Closing or resizing another chapter does not leave this one.
                if (!(e.target as Element).closest('.editor__pane-close, .editor__pane-divider')) activatePane(pane.id)
              }}
              onFocusCapture={() => activatePane(pane.id)}
            >
              {at > 0 && <PaneDivider onDrag={(dx) => resize(at, dx)} />}
              {split && (
                <header
                  className="editor__pane-head"
                  title={t('editor.paneHint')}
                  draggable
                  onDragStart={(e) => {
                    if (!pane.docId) return
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData(CHAPTER_DRAG, pane.docId)
                    setDragged(pane.docId)
                  }}
                  onDragEnd={() => {
                    setDragged(null)
                    setDrop(null)
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1) closeEditorPane(pane.id)
                  }}
                >
                  <span className="editor__pane-title">{title}</span>
                  <button
                    type="button"
                    className="editor__pane-close"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => closeEditorPane(pane.id)}
                    title={t('editor.closePane')}
                    aria-label={t('editor.closePane')}
                  >
                    <Icon name="x" size={13} />
                  </button>
                </header>
              )}
              <EditorPane
                pane={pane}
                active={active}
                split={split}
                last={at === panes.length - 1}
                zoom={viewOf(pane.id).zoom}
                onZoom={(zoom) => patchViews({ [pane.id]: { zoom } })}
                onEditor={onEditor}
              />
              {drop?.paneId === pane.id && (
                <div className={`editor__drop editor__drop--${drop.at}`}>
                  <span>{t(drop.at === 'here' ? 'editor.dropHere' : 'editor.dropBeside')}</span>
                </div>
              )}
            </section>
          )
        })}
      </div>
    </div>
  )
}

/** Draggable divider at the left edge of a pane. */
function PaneDivider({ onDrag }: { onDrag: (dx: number) => void }): JSX.Element {
  const t = useT()
  const startDrag = useDrag(onDrag)
  return (
    <div
      className="editor__pane-divider"
      role="separator"
      aria-orientation="vertical"
      aria-label={t('editor.resizePanes')}
      onMouseDown={startDrag}
    />
  )
}
