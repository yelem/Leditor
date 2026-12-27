/**
 * Chapters open side by side in the text editor. Usually one pane; a chapter
 * dropped on the text opens another next to it.
 *
 * A chapter is open in one pane at most: two editors of one chapter would
 * write over each other's edits.
 *
 * Pure functions: the project store applies them, unit tests check them.
 */

export interface Pane {
  /** Stays with the pane while the chapters in it change. */
  id: string
  docId: string | null
}

export interface PaneLayout {
  /** Left to right, never empty. */
  panes: Pane[]
  /** The pane that has the toolbar, the notes and the assistant. */
  activeId: string
}

export const MAX_PANES = 3

export const singlePane = (docId: string | null): PaneLayout => ({ panes: [{ id: 'p1', docId }], activeId: 'p1' })

export const activePane = (l: PaneLayout): Pane => l.panes.find((p) => p.id === l.activeId) ?? l.panes[0]

/** Open a chapter: go to its pane, or put it into the active one. */
export function openInPanes(l: PaneLayout, docId: string): PaneLayout {
  const open = l.panes.find((p) => p.docId === docId)
  if (open) return open.id === l.activeId ? l : { ...l, activeId: open.id }
  const { id } = activePane(l)
  return { panes: l.panes.map((p) => (p.id === id ? { ...p, docId } : p)), activeId: id }
}

/** Whether a chapter dropped at a pane gets a pane of its own (or moves there). */
export function opensBeside(l: PaneLayout, docId: string): boolean {
  if (l.panes.some((p) => p.docId === docId)) return true
  return l.panes.length < MAX_PANES && l.panes.some((p) => p.docId !== null)
}

/**
 * Open a chapter before or after a pane. One that is open already moves there;
 * with no room for another pane, or nothing open yet, it takes that pane.
 */
export function openBeside(l: PaneLayout, docId: string, atId: string, side: 'before' | 'after'): PaneLayout {
  const open = l.panes.find((p) => p.docId === docId)
  if (open?.id === atId) return { ...l, activeId: atId }
  if (!opensBeside(l, docId)) {
    return { panes: l.panes.map((p) => (p.id === atId ? { ...p, docId } : p)), activeId: atId }
  }
  const rest = l.panes.filter((p) => p !== open)
  const at = rest.findIndex((p) => p.id === atId)
  const pane = open ?? { id: freeId(l), docId }
  const panes = [...rest]
  panes.splice(at === -1 ? rest.length : side === 'before' ? at : at + 1, 0, pane)
  return { panes, activeId: pane.id }
}

function freeId(l: PaneLayout): string {
  for (let n = 1; ; n++) {
    const id = `p${n}`
    if (!l.panes.some((p) => p.id === id)) return id
  }
}

/** Close a pane. The last one stays. */
export function closePane(l: PaneLayout, id: string): PaneLayout {
  const at = l.panes.findIndex((p) => p.id === id)
  if (at === -1 || l.panes.length < 2) return l
  const panes = l.panes.filter((p) => p.id !== id)
  return { panes, activeId: l.activeId === id ? panes[Math.min(at, panes.length - 1)].id : l.activeId }
}

/** Panes whose chapter is gone close; the last one is left empty. */
export function dropMissing(l: PaneLayout, exists: (docId: string) => boolean): PaneLayout {
  let next = l
  for (const p of l.panes) {
    if (p.docId === null || exists(p.docId)) continue
    next =
      next.panes.length > 1
        ? closePane(next, p.id)
        : { ...next, panes: next.panes.map((x) => ({ ...x, docId: null })) }
  }
  return next
}

/**
 * The layout as stored. `lastDocId`, the chapter opened last, is written by
 * older versions too: it wins when the two disagree.
 */
export function parsePanes(raw: unknown, lastDocId: string | null, exists: (docId: string) => boolean): PaneLayout {
  const last = lastDocId && exists(lastDocId) ? lastDocId : null
  const stored = raw as Partial<PaneLayout> | null
  const seen = new Set<string>()
  const panes: Pane[] = []
  for (const p of Array.isArray(stored?.panes) ? (stored.panes as Array<Partial<Pane> | null>) : []) {
    const { id, docId } = p ?? {}
    if (typeof id !== 'string' || typeof docId !== 'string' || !exists(docId)) continue
    if (seen.has(id) || seen.has(docId) || panes.length === MAX_PANES) continue
    seen.add(id).add(docId)
    panes.push({ id, docId })
  }
  if (panes.length === 0) return singlePane(last)
  const activeId = panes.find((p) => p.id === stored?.activeId)?.id ?? panes[0].id
  const layout = { panes, activeId }
  return last ? openInPanes(layout, last) : layout
}
