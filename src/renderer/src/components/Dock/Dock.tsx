import { useRef, useState } from 'react'
import { useUi, type DockSide, type PanelId } from '@renderer/store'
import { useT } from '@renderer/lib/i18n'
import type { TranslationKey } from '@shared/i18n'
import { FileTree } from '@renderer/components/FileTree'
import { ProjectSearch } from '@renderer/components/Search/ProjectSearch'
import { ChatPanel } from '@renderer/components/ChatPanel'
import { NotesPanel } from '@renderer/components/NotesPanel'
import { ActionsSlot } from './dock-actions'
import './dock.css'

/**
 * Docked side panels. Each side holds some of the four panels as tabs; a tab
 * is dragged to reorder it, to the other side's tab strip or body, or onto an
 * edge of the window when that side is hidden or empty.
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

/** One side: tab strip with the panel's actions, and the active panel. */
export function DockColumn({ side }: { side: DockSide }): JSX.Element {
  const t = useT()
  const { dock, activatePanel, movePanel, panelDrag, setPanelDrag } = useUi()
  const ids = dock[side]
  const active = dock.active[side]
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  // Insertion point while a tab hovers the strip (index among the tabs).
  const [insertAt, setInsertAt] = useState<number | null>(null)
  const [overBody, setOverBody] = useState(false)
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

  const drop = (index?: number): void => {
    if (panelDrag) movePanel(panelDrag, side, index)
    setPanelDrag(null)
    setInsertAt(null)
    setOverBody(false)
  }

  return (
    <div className="dock">
      <div className="panel__header dock__header">
        <div
          ref={stripRef}
          className="dock__tabs"
          role="tablist"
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
            drop(indexAt(e.clientX))
          }}
        >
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
              onDragEnd={() => {
                setPanelDrag(null)
                setInsertAt(null)
                setOverBody(false)
              }}
            >
              {t(TITLES[id])}
            </button>
          ))}
        </div>
        <div className="dock__actions" ref={setSlot} />
      </div>
      <div
        className={`dock__body${overBody ? ' is-drop-target' : ''}`}
        onDragOver={(e) => {
          // Only a tab from elsewhere: dropping one on its own body is a no-op.
          if (!isPanelDrag(e) || (panelDrag !== null && ids.includes(panelDrag))) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          setOverBody(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOverBody(false)
        }}
        onDrop={(e) => {
          if (!isPanelDrag(e)) return
          e.preventDefault()
          drop()
        }}
      >
        <ActionsSlot.Provider value={slot}>
          {active && <PanelBody id={active} />}
        </ActionsSlot.Provider>
      </div>
    </div>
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
        movePanel(panelDrag, side)
        setPanelDrag(null)
        setOver(false)
      }}
    >
      <span>{t(side === 'left' ? 'dock.dropLeft' : 'dock.dropRight')}</span>
    </div>
  )
}
