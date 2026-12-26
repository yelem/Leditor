import { useEffect, useLayoutEffect, useRef, useState } from 'react'
// The menu of the project tree.
import '@renderer/components/FileTree/file-tree.css'

export type MenuEntry =
  | { label: string; hint?: string; danger?: boolean; run: () => void }
  | 'separator'

interface ContextMenuProps {
  at: { x: number; y: number }
  entries: MenuEntry[]
  /** The button it was opened with: pressed again, it closes the menu itself. */
  opener?: Element
  onClose: () => void
}

/** A menu at a point of the window, kept inside it. Arrows and Enter work. */
export function ContextMenu({ at, entries, opener, onClose }: ContextMenuProps): JSX.Element {
  const ref = useRef<HTMLUListElement>(null)
  const [pos, setPos] = useState(at)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const openerRef = useRef(opener)
  openerRef.current = opener

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const margin = 6
    const { width, height } = el.getBoundingClientRect()
    setPos({
      x: Math.max(margin, Math.min(at.x, window.innerWidth - width - margin)),
      y:
        at.y + height + margin > window.innerHeight
          ? Math.max(margin, Math.min(at.y - height, window.innerHeight - height - margin))
          : at.y
    })
    const before = document.activeElement
    el.focus({ preventScroll: true })
    return () => {
      // Unless the chosen entry has put the focus somewhere itself.
      const active = document.activeElement
      if (before instanceof HTMLElement && (active === document.body || active === null || el.contains(active))) {
        before.focus({ preventScroll: true })
      }
    }
  }, [at])

  useEffect(() => {
    const onDown = (e: PointerEvent): void => {
      const target = e.target as Node
      if (!ref.current?.contains(target) && !openerRef.current?.contains(target)) closeRef.current()
    }
    const onBlur = (): void => closeRef.current()
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  const onKeyDown = (e: React.KeyboardEvent): void => {
    e.stopPropagation()
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault()
      onClose()
      return
    }
    const list = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    const i = list.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      list[(i + step + list.length) % list.length]?.focus()
    } else if (e.key === 'Enter' && i >= 0) {
      e.preventDefault()
      list[i].click()
    }
  }

  return (
    <ul
      ref={ref}
      className="ctx cv-menu"
      role="menu"
      tabIndex={-1}
      style={{ left: pos.x, top: pos.y }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {entries.map((e, i) =>
        e === 'separator' ? (
          <li key={i} className="ctx__sep" role="separator" />
        ) : (
          <li
            key={i}
            role="menuitem"
            tabIndex={-1}
            className={`ctx__item${e.danger ? ' ctx__item--danger' : ''}`}
            onClick={() => {
              onClose()
              e.run()
            }}
          >
            <span>{e.label}</span>
            {e.hint && <span className="cv-menu__hint">{e.hint}</span>}
          </li>
        )
      )}
    </ul>
  )
}
