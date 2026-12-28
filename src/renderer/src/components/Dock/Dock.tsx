import { Fragment, useEffect, useRef, useState } from 'react'
import { useUi, type DockGroup, type DockSide, type PanelId } from '@renderer/store'
import { useDrag } from '@renderer/components/Layout/useDrag'
import { onZoomWheel, zoomKey } from '@renderer/lib/zoom-input'
import { useT } from '@renderer/lib/i18n'
import type { TranslationKey } from '@shared/i18n'
import { FileTree } from '@renderer/components/FileTree'
import { ProjectSearch } from '@renderer/components/Search/ProjectSearch'
import { ChatPanel } from '@renderer/components/ChatPanel'
import { Trash } from '@renderer/components/Trash/Trash'
import { NotesPanel } from '@renderer/components/NotesPanel'
import { ActionsSlot } from './dock-actions'
import './dock.css'

/**
 * Docked side panels. Each side holds some of the panels as tabs, in one
 * group or in several stacked ones. A tab is dragged to reorder it, to another
 * group's strip or the middle of its body (one more tab there), to the top or
 * bottom of a body (a group of its own above or below), or onto an edge of the
 * window when that side is hidden or empty.
 *
 * Ctrl and the wheel over a panel change the size of its contents.
 */

/** Private drag type: a tab dropped on the editor must not paste anything. */
const DRAG_TYPE = 'application/x-leditor-panel'

const TITLES: Record<PanelId, TranslationKey> = {
  project: 'tree.panelTitle',
  search: 'search.tab',
  chat: 'rpanel.assistant',
  notes: 'rpanel.notes'
}

function PanelBody({ id }: { id: PanelId }): JSX.Element {
  switch (id) {
    case 'project':
      return <FileTree />
    case 'search':
      return <ProjectSearch />
    case 'chat':
      return <ChatPanel />
    case 'notes':
      return <NotesPanel />
  }
}

function isPanelDrag(e: React.DragEvent): boolean {
  return e.dataTransfer.types.includes(DRAG_TYPE)
}

/** A stacked group is not made lower than this by dragging its divider, px. */
const MIN_GROUP_HEIGHT = 120

/** One side: its groups, top to bottom, with dividers between them. */
export function DockColumn({ side }: { side: DockSide }): JSX.Element {
  const { dock } = useUi()
  // Below every panel of the left side; on the right when all of them are there.
  const withTrash = side === (dock.left.length > 0 ? 'left' : 'right')
  // Shares of the whole: below 1 in all, flex-grow would leave a part empty.
  const total = dock[side].reduce((n, g) => n + g.size, 0)
  return (
    <div className="dock">
      <div className="dock__stack">
        {dock[side].map((group, i) => (
          <Fragment key={group.id}>
            {i > 0 && <StackDivider side={side} upper={dock[side][i - 1]} />}
            <DockGroupView side={side} group={group} share={(group.size / total) * 100} />
          </Fragment>
        ))}
      </div>
      {withTrash && <Trash />}
    </div>
  )
}

/** Draggable divider between two stacked groups. */
function StackDivider({ side, upper }: { side: DockSide; upper: DockGroup }): JSX.Element {
  const t = useT()
  const { resizeStack } = useUi()
  const ref = useRef<HTMLDivElement>(null)
  const startDrag = useDrag((dy) => {
    const above = ref.current?.previousElementSibling?.getBoundingClientRect().height ?? 0
    const below = ref.current?.nextElementSibling?.getBoundingClientRect().height ?? 0
    const total = above + below
    if (total < MIN_GROUP_HEIGHT * 2) return
    const height = Math.min(total - MIN_GROUP_HEIGHT, Math.max(MIN_GROUP_HEIGHT, above + dy))
    resizeStack(side, upper.id, height / total)
  }, 'y')
  return (
    <div
      ref={ref}
      className="dock__divider"
      role="separator"
      aria-orientation="horizontal"
      aria-label={t('dock.resizeStack')}
      onMouseDown={startDrag}
    />
  )
}

/** Where on a body a dragged tab is: a group of its own, or one more tab. */
type BodyDrop = 'above' | 'below' | 'tab'

const BODY_DROP_LABEL: Record<BodyDrop, TranslationKey> = {
  above: 'dock.dropAbove',
  below: 'dock.dropBelow',
  tab: 'dock.dropTab'
}

/** One group: tab strip with the panel's actions, and the active panel. */
function DockGroupView({ side, group, share }: { side: DockSide; group: DockGroup; share: number }): JSX.Element {
  const t = useT()
  const { activatePanel, movePanel, panelDrag, setPanelDrag, panelZoom, zoomPanel } = useUi()
  const { tabs: ids, active } = group
  const zoom = panelZoom[active] ?? 1
  const bodyRef = useRef<HTMLDivElement>(null)
  useEffect(
    () => (bodyRef.current ? onZoomWheel(bodyRef.current, (step) => zoomPanel(active, step)) : undefined),
    [active, zoomPanel]
  )
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  // Insertion point while a tab hovers the strip (index among the tabs).
  const [insertAt, setInsertAt] = useState<number | null>(null)
  const [bodyDrop, setBodyDrop] = useState<BodyDrop | null>(null)
  const stripRef = useRef<HTMLDivElement>(null)

  const indexAt = (clientX: number): number => {
    const tabs = stripRef.current?.querySelectorAll<HTMLElement>('.dock__tab') ?? []
    let i = 0
    for (const tab of tabs) {
      const r = tab.getBoundingClientRect()
      if (clientX < r.left + r.width / 2) return i
      i++
    }
    return i
  }

  const endDrag = (): void => {
    setPanelDrag(null)
    setInsertAt(null)
    setBodyDrop(null)
  }

  /** The upper and lower thirds of a body split it; the middle adds a tab. */
  const bodyDropAt = (e: React.DragEvent): BodyDrop | null => {
    const own = panelDrag !== null && ids.includes(panelDrag)
    // Its only tab is already where it would land.
    if (own && ids.length === 1) return null
    const r = e.currentTarget.getBoundingClientRect()
    const y = (e.clientY - r.top) / r.height
    if (y < 1 / 3) return 'above'
    if (y > 2 / 3) return 'below'
    return own ? null : 'tab'
  }

  return (
    <section className="dock__group" style={{ flexGrow: share }}>
      {/* The whole header takes a tab, not only the strip of the tabs. */}
      <div
        className={`panel__header dock__header${insertAt !== null ? ' is-drop' : ''}`}
        onDragOver={(e) => {
          if (!isPanelDrag(e)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          setInsertAt(indexAt(e.clientX))
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setInsertAt(null)
        }}
        onDrop={(e) => {
          if (!isPanelDrag(e)) return
          e.preventDefault()
          if (panelDrag) {
            movePanel(panelDrag, { side, groupId: group.id, index: indexAt(e.clientX) })
          }
          endDrag()
        }}
      >
        <div ref={stripRef} className="dock__tabs" role="tablist">
          {ids.map((id, i) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={id === active}
              className={
                'dock__tab' +
                (id === active ? ' is-active' : '') +
                (id === panelDrag ? ' is-dragging' : '') +
                (insertAt === i ? ' is-insert-before' : '') +
                (insertAt === ids.length && i === ids.length - 1 ? ' is-insert-after' : '')
              }
              title={t('dock.dragHint')}
              draggable
              onClick={() => activatePanel(id)}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData(DRAG_TYPE, id)
                setPanelDrag(id)
              }}
              onDragEnd={endDrag}
            >
              {t(TITLES[id])}
            </button>
          ))}
        </div>
        <div className="dock__tail">
          {zoom !== 1 && (
            <button
              type="button"
              className="dock__zoom"
              title={t('editor.zoomTitle')}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => zoomPanel(active, null)}
            >
              {Math.round(zoom * 100)}%
            </button>
          )}
          <div className="dock__actions" ref={setSlot} />
        </div>
      </div>
      <div
        ref={bodyRef}
        className="dock__body"
        onKeyDown={(e) => {
          // Not from a dialog of the panel: it is elsewhere on the page.
          const step = e.currentTarget.contains(e.target as Node) ? zoomKey(e) : null
          if (step === null) return
          e.preventDefault()
          zoomPanel(active, step === 'reset' ? null : step)
        }}
        onDragOver={(e) => {
          if (!isPanelDrag(e)) return
          const at = bodyDropAt(e)
          setBodyDrop(at)
          // Taken also where it would change nothing: a "no entry" sign reads as a fault.
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setBodyDrop(null)
        }}
        onDrop={(e) => {
          if (!isPanelDrag(e)) return
          e.preventDefault()
          const at = bodyDropAt(e)
          if (panelDrag && at) {
            const target = { side, groupId: group.id }
            movePanel(panelDrag, at === 'tab' ? target : { ...target, split: at })
          }
          endDrag()
        }}
      >
        <ActionsSlot.Provider value={slot}>
          <div className="dock__content" style={{ zoom }}>
            <PanelBody id={active} />
          </div>
        </ActionsSlot.Provider>
        {bodyDrop && (
          <div className={`dock__drop dock__drop--${bodyDrop}`}>
            <span>{t(BODY_DROP_LABEL[bodyDrop])}</span>
          </div>
        )}
      </div>
    </section>
  )
}

/**
 * Drop strip at a window edge, shown while a tab is dragged and that side is
 * not on screen (hidden, or left with no panels).
 */
export function DockEdge({ side }: { side: DockSide }): JSX.Element | null {
  const t = useT()
  const { panelDrag, movePanel, setPanelDrag } = useUi()
  const [over, setOver] = useState(false)
  if (!panelDrag) return null
  return (
    <div
      className={`dock-edge dock-edge--${side}${over ? ' is-over' : ''}`}
      onDragOver={(e) => {
        if (!isPanelDrag(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (!isPanelDrag(e)) return
        e.preventDefault()
        movePanel(panelDrag, { side })
        setPanelDrag(null)
        setOver(false)
      }}
    >
      <span>{t(side === 'left' ? 'dock.dropLeft' : 'dock.dropRight')}</span>
    </div>
  )
}
