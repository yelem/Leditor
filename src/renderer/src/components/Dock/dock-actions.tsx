import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** The header slot of the side a panel is docked on, for its own buttons. */
export const ActionsSlot = createContext<HTMLElement | null>(null)

/** Render a panel's header buttons (e.g. "new chapter") next to the tabs. */
export function DockActions({ children }: { children: ReactNode }): JSX.Element | null {
  const slot = useContext(ActionsSlot)
  return slot ? createPortal(children, slot) : null
}
