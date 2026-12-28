/**
 * Where the side panels are. Each side is a stack of groups, top to bottom; a
 * group shows its panels as tabs. Usually a side is one group; a panel can also
 * be put above or below another one, to see both at once.
 *
 * Pure functions: the UI store applies them, unit tests check them.
 */

export type PanelId = 'project' | 'search' | 'chat' | 'notes'
export type DockSide = 'left' | 'right'

export const ALL_PANELS: readonly PanelId[] = ['project', 'search', 'chat', 'notes']

export interface DockGroup {
  id: string
  /** Never empty: a group that loses its last tab is removed. */
  tabs: PanelId[]
  active: PanelId
  /** Share of the side's height, relative to the other groups. */
  size: number
}

export type DockLayout = Record<DockSide, DockGroup[]>

/** Where a dragged panel lands. */
export type DockTarget =
  /** Among a group's tabs, at an index (the end when omitted). */
  | { side: DockSide; groupId?: string; index?: number }
  /** In a group of its own above or below another one. */
  | { side: DockSide; groupId: string; split: 'above' | 'below' }

const group = (tabs: PanelId[], active: PanelId, size = 1): DockGroup => ({
  id: crypto.randomUUID(),
  tabs,
  active,
  size
})

export function defaultDock(): DockLayout {
  return { left: [group(['project', 'search'], 'project')], right: [group(['chat', 'notes'], 'chat')] }
}

/** The group a panel is in. */
export function locate(dock: DockLayout, id: PanelId): { side: DockSide; group: DockGroup } {
  for (const side of ['left', 'right'] as const) {
    const found = dock[side].find((g) => g.tabs.includes(id))
    if (found) return { side, group: found }
  }
  throw new Error(`Panel ${id} is not docked`)
}

/** Stored tabs; null when they are not. The panel of cards is a part of the canvas now. */
function panelList(v: unknown): PanelId[] | null {
  if (!Array.isArray(v)) return null
  const tabs = v.filter((id) => id !== 'cards')
  return tabs.every((id) => ALL_PANELS.includes(id)) ? tabs : null
}

/** One side as stored: groups, or the single list of tabs kept up to 1.0.39. */
function loadSide(raw: unknown, legacyActive: unknown): DockGroup[] | null {
  const list = panelList(raw)
  if (list) return list.length === 0 ? [] : [group(list, list.find((id) => id === legacyActive) ?? list[0])]
  if (!Array.isArray(raw)) return null
  const groups: DockGroup[] = []
  for (const item of raw as Array<Partial<DockGroup> | null>) {
    const tabs = panelList(item?.tabs)
    if (!item || !tabs || !item.tabs?.length) return null
    if (tabs.length === 0) continue
    const { active, size } = item
    groups.push(
      group(
        tabs,
        tabs.find((id) => id === active) ?? tabs[0],
        typeof size === 'number' && Number.isFinite(size) && size > 0 ? size : 1
      )
    )
  }
  return groups
}

/** A stored layout, if it places every panel once (the assistant may be turned off); else null. */
export function parseDock(raw: unknown): DockLayout | null {
  if (!raw || typeof raw !== 'object') return null
  const d = raw as { left?: unknown; right?: unknown; active?: Partial<Record<DockSide, unknown>> }
  const left = loadSide(d.left, d.active?.left)
  const right = loadSide(d.right, d.active?.right)
  if (!left || !right) return null
  const groups = [...left, ...right]
  const all = groups.flatMap((g) => g.tabs)
  const placed = new Set(all)
  if (placed.size !== all.length || ALL_PANELS.some((id) => id !== 'chat' && !placed.has(id))) return null
  return { left, right }
}

const mapGroups = (dock: DockLayout, fn: (g: DockGroup) => DockGroup): DockLayout => ({
  left: dock.left.map(fn),
  right: dock.right.map(fn)
})

/** The layout with the assistant's panel, or without a trace of it. */
export function withAssistant(dock: DockLayout, on: boolean): DockLayout {
  const has = [...dock.left, ...dock.right].some((g) => g.tabs.includes('chat'))
  if (has === on) return dock
  if (on) {
    // Back to its usual place: the first tab on the right.
    const [first, ...rest] = dock.right
    return { ...dock, right: first ? [{ ...first, tabs: ['chat', ...first.tabs], active: 'chat' }, ...rest] : [group(['chat'], 'chat')] }
  }
  const drop = (groups: DockGroup[]): DockGroup[] =>
    groups.flatMap((g) => {
      const tabs = g.tabs.filter((id) => id !== 'chat')
      return tabs.length === 0 ? [] : [{ ...g, tabs, active: g.active === 'chat' ? tabs[0] : g.active }]
    })
  return { left: drop(dock.left), right: drop(dock.right) }
}

/** Show a panel in its group. */
export function activate(dock: DockLayout, id: PanelId): DockLayout {
  return mapGroups(dock, (g) => (g.tabs.includes(id) ? { ...g, active: id } : g))
}

/** Whether dropping a panel there would change anything. */
export function canSplit(dock: DockLayout, id: PanelId, groupId: string): boolean {
  const from = locate(dock, id).group
  return from.id !== groupId || from.tabs.length > 1
}

export function movePanel(dock: DockLayout, id: PanelId, target: DockTarget): DockLayout {
  const from = locate(dock, id).group
  const at = from.tabs.indexOf(id)
  if ('split' in target && !canSplit(dock, id, target.groupId)) return dock

  // Take it out; the group it left shows the neighbour. An emptied group stays
  // until the end: it may be the very one the panel goes back into.
  let next = mapGroups(dock, (g) => {
    if (g.id !== from.id) return g
    const tabs = g.tabs.filter((tab) => tab !== id)
    const neighbour = tabs[Math.min(at, tabs.length - 1)] ?? g.active
    return { ...g, tabs, active: g.active === id ? neighbour : g.active }
  })

  const side = [...next[target.side]]
  const i = target.groupId ? side.findIndex((g) => g.id === target.groupId) : 0
  const goal = side[i]
  if (!goal) {
    side.push(group([id], id))
  } else if ('split' in target) {
    // The two share the height the one had.
    side[i] = { ...goal, size: goal.size / 2 }
    side.splice(target.split === 'above' ? i : i + 1, 0, group([id], id, goal.size / 2))
  } else {
    let to = target.index ?? goal.tabs.length
    // Moving right within the same strip: the removal shifted the target.
    if (goal.id === from.id && target.index !== undefined && target.index > at) to -= 1
    const tabs = [...goal.tabs]
    tabs.splice(Math.max(0, Math.min(to, tabs.length)), 0, id)
    side[i] = { ...goal, tabs, active: id }
  }
  next = { ...next, [target.side]: side }
  const filled = (g: DockGroup): boolean => g.tabs.length > 0
  return { left: next.left.filter(filled), right: next.right.filter(filled) }
}

/** Divide the height of a group and the one below it: `share` goes to the upper. */
export function resizeGroups(dock: DockLayout, side: DockSide, upperId: string, share: number): DockLayout {
  const i = dock[side].findIndex((g) => g.id === upperId)
  const upper = dock[side][i]
  const lower = dock[side][i + 1]
  if (!upper || !lower || !(share > 0 && share < 1)) return dock
  const total = upper.size + lower.size
  const groups = [...dock[side]]
  groups[i] = { ...upper, size: total * share }
  groups[i + 1] = { ...lower, size: total * (1 - share) }
  return { ...dock, [side]: groups }
}

// --- Size of the contents ---

const MIN_PANEL_ZOOM = 0.7
const MAX_PANEL_ZOOM = 2

export type PanelZoom = Partial<Record<PanelId, number>>

/** Stored sizes: only what is a size of a panel there is. */
export function parsePanelZoom(raw: unknown): PanelZoom {
  const out: PanelZoom = {}
  if (!raw || typeof raw !== 'object') return out
  for (const id of ALL_PANELS) {
    const v = (raw as Record<string, unknown>)[id]
    if (typeof v === 'number' && v >= MIN_PANEL_ZOOM && v <= MAX_PANEL_ZOOM && v !== 1) out[id] = v
  }
  return out
}

/** One panel larger or smaller by steps of 10%; null: back to its usual size. */
export function stepPanelZoom(all: PanelZoom, id: PanelId, steps: number | null): PanelZoom {
  const now = all[id] ?? 1
  const next =
    steps === null
      ? 1
      : Math.round(Math.min(MAX_PANEL_ZOOM, Math.max(MIN_PANEL_ZOOM, now + steps / 10)) * 10) / 10
  if (next === now) return all
  const { [id]: _old, ...rest } = all
  return next === 1 ? rest : { ...rest, [id]: next }
}
