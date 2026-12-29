import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/react'
import type { ProjectManifest } from '@shared/project-types'
import {
  type CanvasItem,
  type LinkEnd,
  type LinkItem,
  type RichDoc,
  dropLooseLinks,
  emptyRich,
  richFromText,
  richText,
  sanitizeItems
} from '@shared/canvas-types'
import {
  type Guide,
  type Handle,
  type InkPoint,
  type Point,
  type Rect,
  FRAME_TITLE_HEIGHT,
  alignItems,
  contains,
  copyItems,
  distributeItems,
  eraseStroke,
  hitItem,
  inRect,
  inflate,
  intersects,
  itemAt,
  itemBounds,
  linkShape,
  linkShapes,
  moveItem,
  movedWith,
  rectOf,
  rubbed,
  reorder,
  resizeRect,
  scaleItem,
  snapToBoxes,
  strokeGeometry,
  union,
  withGroups
} from '@shared/canvas-geometry'
import { arrangeByLinks, changes, layItems } from '@shared/canvas-layout'
import { type CardKind, workOf } from '@shared/card-types'
import { MAX_IMAGE_BYTES } from '@shared/image-types'
import { useAssistant, useCards, useProject, useUi } from '@renderer/store'
import { findNode, findNodeTitle, indexTree } from '@renderer/lib/tree'
import { ipcErrorText } from '@renderer/lib/ipc-error'
import { useT } from '@renderer/lib/i18n'
import { NODE_DRAG } from '@renderer/lib/chapter-drag'
import { Icon, type IconName } from '@renderer/components/common/Icon'
import { formatShortcut } from '@renderer/components/Palette/commands'
import { preparePicture } from '@renderer/components/Editor/image'
import { CenterTabs } from '@renderer/components/Layout/CenterTabs'
import { openCardsDialog } from '@renderer/components/Cards/cards-ui'
import { useCollectRun } from '@renderer/components/Cards/collect-store'
import { onShowWhole, useCanvas } from './canvas-store'
import { ContextMenu, type MenuEntry } from './ContextMenu'
import { ItemView, type ItemEvents } from './ItemView'
import { Minimap } from './Minimap'
import { type ArrangeAs, type Look, Options, markAll, useDismiss, withLook } from './Options'
import { CanvasName } from './CanvasName'
import { rememberCanvas } from './book-canvas'
import { Picker } from './Picker'
import { inkColor, inkOn, inkPath } from './ink'
import { type Tool, TOOL_KEYS, isBrush, toolKey, useToolSettings } from './tools'
import { type View, fitRect, loadView, saveView, toScreen, toWorld, zoomAt } from './view'
import './canvas.css'

const CLIP_TYPE = 'application/x-leditor-canvas'

const GRID = 24
const CARD_SIZE = { w: 240, h: 140 }
const CHAPTER_SIZE = { w: 240, h: 120 }
/** How near (screen px) a press counts as on a thin line, and lines snap. */
const SLACK = 6
const DRAG_START = 4
/** Near an edge (screen px) a drag moves the canvas, after a moment, this fast (px a second). */
const EDGE = 32
const EDGE_DELAY = 200
const EDGE_SPEED = 900

/** Copied items, for the menu's "Paste": pages cannot read the clipboard. */
let copied: CanvasItem[] = []
let copiedFrom = ''

type Gesture =
  | { type: 'pan'; start: Point; view: View }
  | { type: 'marquee'; start: Point; end: Point; keep: ReadonlySet<string> }
  | {
      type: 'move'
      start: Point
      ids: ReadonlySet<string>
      box: Rect
      others: Rect[]
      from: CanvasItem[]
      moved: boolean
      /** Pressed without Shift on one of several: a plain click picks it. */
      pick: Set<string> | null
    }
  | { type: 'resize'; start: Point; handle: Handle; box: Rect; ids: ReadonlySet<string>; from: CanvasItem[]; ratio: boolean }
  | { type: 'ink'; points: InkPoint[]; simulate: boolean; straight: boolean }
  | { type: 'erase'; last: Point }
  | { type: 'draw'; what: 'shape' | 'frame' | 'text'; start: Point; end: Point }
  | { type: 'link'; from: LinkEnd; to: Point; target: string | null; start: Point }
  | { type: 'end'; id: string; side: 'from' | 'to'; to: Point; target: string | null }

/** What goes on past the edge of the screen: the canvas moves along with it. */
const EDGE_GESTURES: ReadonlySet<Gesture['type']> = new Set(['marquee', 'move', 'resize', 'draw', 'link', 'end'])

/** The keys a gesture looks at. */
interface Keys {
  shiftKey: boolean
  ctrlKey: boolean
  metaKey: boolean
}

interface TextEdit {
  id: string
  /** Rich text of an item, or the plain label of an arrow or a frame. */
  kind: 'rich' | 'label'
}

const newId = (): string => crypto.randomUUID()

/** Shown when the canvas node or its project changes: a fresh view of it. */
export function Canvas(): JSX.Element | null {
  const { projectPath, manifest, canvasId, restoreCount } = useProject()
  if (!projectPath || !manifest || !canvasId) return null
  return (
    <CanvasStage
      key={`${projectPath}\n${canvasId}\n${restoreCount}`}
      path={projectPath}
      manifest={manifest}
      id={canvasId}
      version={restoreCount}
    />
  )
}

function CanvasStage({
  path,
  manifest,
  id,
  version
}: {
  path: string
  manifest: ProjectManifest
  id: string
  version: number
}): JSX.Element {
  const t = useT()
  const { openFromCanvas, canvasFocus } = useProject()
  const { focusMode, toggleFocus } = useUi()
  const { session, actions } = useCanvas(path, id, version)
  const { items, ready } = session
  const cards = useCards()
  const workId = useMemo(() => workOf(manifest.tree, id), [manifest.tree, id])

  useEffect(() => rememberCanvas(path, workId, id), [path, workId, id])
  const run = useCollectRun()

  const stageRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [view, setViewState] = useState<View | null>(null)
  const viewRef = useRef<View>({ x: 0, y: 0, z: 1 })
  const setView = useCallback((v: View): void => {
    viewRef.current = v
    setViewState(v)
  }, [])

  const [tools, changeTools] = useToolSettings()
  const { prefs } = tools
  const [tool, setToolState] = useState<Tool>('select')
  const [spaceDown, setSpaceDown] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [editing, setEditing] = useState<TextEdit | null>(null)
  const [textEditor, setTextEditor] = useState<Editor | null>(null)
  const [gesture, setGestureState] = useState<Gesture | null>(null)
  const gestureRef = useRef<Gesture | null>(null)
  const [guides, setGuides] = useState<Guide[]>([])
  const [menu, setMenu] = useState<{ at: Point; world: Point; ids: ReadonlySet<string>; opener?: Element } | null>(null)
  const assistant = useAssistant()
  const [popup, setPopup] = useState<'card' | 'chapter' | 'settings' | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** Said in the same place, but nothing went wrong. */
  const [notice, setNotice] = useState<string | null>(null)
  /** The pointer that does the gesture. */
  const gesturePointer = useRef(-1)
  /** The buttons it began with. */
  const gestureButtons = useRef(0)
  /** Where the pointer of the gesture is on the stage, and the keys held. */
  const pointer = useRef<{ p: Point; keys: Keys; wheel: boolean } | null>(null)
  const inkRef = useRef<SVGPathElement>(null)
  const inkFrame = useRef(0)
  const eraserRef = useRef<HTMLDivElement>(null)
  /** Where the pointer was last, on the canvas: pasted things go there. */
  const pointerRef = useRef<Point | null>(null)
  const touches = useRef(new Map<number, Point>())
  const pinch = useRef<{ dist: number; mid: Point; view: View } | null>(null)
  /** A pen was used: fingers then move the canvas and never draw. */
  const penSeen = useRef(false)

  const setGesture = (g: Gesture | null): void => {
    gestureRef.current = g
    setGestureState(g)
  }

  const links = useMemo(() => linkShapes(items), [items])
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const cardById = useMemo(() => new Map(cards.cards.map((c) => [c.id, c])), [cards.cards])
  const treeIndex = useMemo(() => indexTree(manifest.tree), [manifest.tree])
  const chapters = useMemo(() => {
    const out = new Map<string, { title: string; synopsis: string }>()
    for (const i of items) {
      if (i.type !== 'chapter' || out.has(i.docId)) continue
      const node = treeIndex.nodeOf.get(i.docId)
      if (node) out.set(i.docId, { title: node.title, synopsis: node.synopsis ?? '' })
    }
    return out
  }, [items, treeIndex])
  const picked = useMemo(() => items.filter((i) => selected.has(i.id)), [items, selected])

  // Everything a handler needs, as of the last render.
  const now = { items, links, byId, selected, editing, tool, tools, spaceDown, view: viewRef.current }
  const live = useRef(now)
  live.current = now

  // --- The stage: its size, the first view, the wheel ---

  useLayoutEffect(() => {
    const el = stageRef.current
    if (!el) return
    const measure = (): void => setSize({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    el.focus({ preventScroll: true })
    return () => observer.disconnect()
  }, [])

  const fit = useCallback(
    (ids?: ReadonlySet<string>): void => {
      const { items: all, links: shapes } = live.current
      const box = union(all.filter((i) => !ids || ids.has(i.id)).map((i) => itemBounds(i, shapes)))
      setView(box ? fitRect(box, size) : { x: size.w / 2, y: size.h / 2, z: 1 })
    },
    [size, setView]
  )

  useLayoutEffect(() => {
    if (view || !ready || size.w === 0) return
    const stored = loadView(path, id)
    if (stored) setView(stored)
    else fit()
  }, [view, ready, size, path, id, fit, setView])

  // Remembered once the moving is over, and on leaving.
  useEffect(() => {
    if (!view) return
    const timer = window.setTimeout(() => saveView(path, id, view), 300)
    return () => window.clearTimeout(timer)
  }, [view, path, id])
  const hasView = view !== null
  useEffect(() => {
    if (!hasView) return
    return () => saveView(path, id, viewRef.current)
  }, [hasView, path, id])

  // Arranged from a window over the canvas.
  const fitRef = useRef(fit)
  fitRef.current = fit
  useEffect(() => onShowWhole((changed) => changed === id && window.setTimeout(() => fitRef.current(), 50)), [id])
  /** Put what is connected together (the selection, or all cards). */
  const arrange = (ids?: ReadonlySet<string>): void => {
    const next = arrangeByLinks(actions.get(), ids)
    if (!changes(actions.get(), next)) {
      setNotice(t('canvas.nothingToArrange'))
      return
    }
    setNotice(null)
    actions.apply(next)
    window.setTimeout(() => fitRef.current(), 50)
  }

  /**
   * What can be done about relations (of the selection, or of everything):
   * arrange by them, or have them found when the cards have none.
   */
  const relationsOf = (ids?: ReadonlySet<string>): 'arrange' | 'find' | null => {
    const has = (id: string): boolean => !ids || ids.has(id)
    if (items.some((i) => i.type === 'link' && 'item' in i.from && 'item' in i.to && has(i.from.item) && has(i.to.item))) return 'arrange'
    return assistant && items.filter((i) => i.type === 'card' && has(i.id)).length > 1 ? 'find' : null
  }
  const findRelations = (): void => openCardsDialog({ type: 'collect', task: 'relations', canvasId: id })
  const relationsEntry = (ids?: ReadonlySet<string>): MenuEntry[] => {
    const what = relationsOf(ids)
    if (!what) return []
    return [what === 'arrange' ? { label: t('canvas.arrange'), run: () => arrange(ids) } : { label: t('canvas.findRelations'), run: findRelations }]
  }

  /** By the arrows it takes a while, and the open menu asks at every drawing. */
  const byLinks = useRef<{ items: CanvasItem[]; ids: ReadonlySet<string>; out: CanvasItem[] } | null>(null)
  /** The canvas with the selection arranged in one of the ways of the menu. */
  const arranged = (as: ArrangeAs): CanvasItem[] => {
    const list = actions.get()
    if (as === 'links') {
      if (byLinks.current?.items !== list || byLinks.current.ids !== selected) {
        byLinks.current = { items: list, ids: selected, out: arrangeByLinks(list, selected) }
      }
      return byLinks.current.out
    }
    if (as === 'grid' || as === 'row' || as === 'column') return layItems(list, selected, as, links)
    if (as === 'spreadX' || as === 'spreadY') return distributeItems(list, selected, as === 'spreadX' ? 'x' : 'y', links)
    return alignItems(list, selected, as, links)
  }

  /** Bring an item to the middle, and select it. */
  const showItem = useCallback(
    (item: CanvasItem): void => {
      const b = itemBounds(item, live.current.links)
      const z = Math.max(0.6, viewRef.current.z)
      setView({ x: size.w / 2 - (b.x + b.w / 2) * z, y: size.h / 2 - (b.y + b.h / 2) * z, z })
      setSelected(new Set([item.id]))
    },
    [size, setView]
  )
  // Asked to show an item (a card found from a chapter, say).
  const shownFocus = useRef(0)
  useEffect(() => {
    if (!canvasFocus || !hasView || shownFocus.current === canvasFocus.seq) return
    shownFocus.current = canvasFocus.seq
    const item = live.current.byId.get(canvasFocus.itemId)
    if (!item) return
    showItem(item)
  }, [canvasFocus, hasView, showItem])

  /** What a gesture does when the view changes (see `follow`). */
  const followRef = useRef<() => void>(() => undefined)
  const wheelZoom = prefs.wheelZoom
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      const v = viewRef.current
      // A line or a page at a time on some mice.
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1
      const dx = e.deltaX * unit
      const dy = e.deltaY * unit
      // Ctrl+wheel, also what a pinch on a touchpad arrives as.
      if ((e.ctrlKey || e.metaKey) !== wheelZoom) {
        const r = el.getBoundingClientRect()
        const step = Math.max(-0.5, Math.min(0.5, -dy * (Math.abs(dy) < 40 ? 0.01 : 0.0018)))
        setView(zoomAt(v, { x: e.clientX - r.left, y: e.clientY - r.top }, v.z * Math.exp(step)))
      } else if (e.shiftKey && dx === 0) setView({ ...v, x: v.x - dy })
      else setView({ ...v, x: v.x - dx, y: v.y - dy })
      followRef.current()
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [setView, wheelZoom])

  const zoomBy = (k: number): void =>
    setView(zoomAt(viewRef.current, { x: size.w / 2, y: size.h / 2 }, viewRef.current.z * k))
  const zoomTo = (z: number): void => setView(zoomAt(viewRef.current, { x: size.w / 2, y: size.h / 2 }, z))

  // --- Editing texts ---

  const endEdit = useCallback((): void => {
    const edit = live.current.editing
    if (!edit) return
    setEditing(null)
    setTextEditor(null)
    const item = actions.get().find((i) => i.id === edit.id)
    // A text left empty is nothing.
    if (item?.type === 'text' && !richText(item.doc).trim()) {
      actions.live(actions.get().filter((i) => i.id !== item.id))
      setSelected(new Set())
    }
    actions.commit()
    stageRef.current?.focus({ preventScroll: true })
  }, [actions])
  // Leaving the canvas ends what is being done on it.
  useEffect(
    () => () => {
      if (live.current.editing) endEdit()
      actions.commit()
    },
    [actions, endEdit]
  )

  const startEdit = (item: CanvasItem): void => {
    if (item.locked) return
    if ('doc' in item) setEditing({ id: item.id, kind: 'rich' })
    else if (item.type === 'link' || item.type === 'frame') setEditing({ id: item.id, kind: 'label' })
    else return
    setSelected(new Set([item.id]))
  }

  const openItem = (item: CanvasItem): void => {
    if (item.type === 'card') {
      if (cardById.has(item.cardId)) openCardsDialog({ type: 'card', id: item.cardId })
    } else if (item.type === 'chapter') {
      if (findNode(manifest.tree, item.docId)) openFromCanvas(item.docId)
    } else startEdit(item)
  }

  const events = useMemo<ItemEvents>(
    () => ({
      onHeight: (itemId, height) => {
        actions.adjust((all) => {
          const item = all.find((i) => i.id === itemId)
          if (!item || !('doc' in item)) return all
          // A note and a shape are at least as tall as they were made.
          const h = item.type === 'text' ? height : Math.max(item.h, height)
          if (Math.abs(h - item.h) < 1) return all
          return all.map((i) => (i.id === itemId ? { ...i, h } : i))
        })
      },
      onText: (itemId, doc: RichDoc) =>
        actions.live(actions.get().map((i) => (i.id === itemId && 'doc' in i ? { ...i, doc } : i))),
      onEditor: setTextEditor,
      onDone: endEdit
    }),
    [actions, endEdit]
  )

  const setTool = (next: Tool): void => {
    abortGesture()
    endEdit()
    setToolState(next)
    setPopup(null)
    if (next !== 'select') setSelected(new Set())
    stageRef.current?.focus({ preventScroll: true })
  }

  // --- Adding things ---

  const middle = (): Point => toWorld(viewRef.current, { x: size.w / 2, y: size.h / 2 })

  /** A free place near a point: a pile of things on one spot hides them. */
  const freeSpot = (at: Point, s: { w: number; h: number }): Point => {
    const spot = { x: at.x - s.w / 2, y: at.y - s.h / 2 }
    const taken = live.current.items.filter((i) => i.type !== 'link' && i.type !== 'frame' && i.type !== 'stroke')
    for (let n = 0; n < 40 && taken.some((i) => Math.abs(i.x - spot.x) < 16 && Math.abs(i.y - spot.y) < 16); n++) {
      spot.x += 28
      spot.y += 28
    }
    return { x: Math.round(spot.x), y: Math.round(spot.y) }
  }

  const add = (made: CanvasItem[]): void => {
    actions.apply([...actions.get(), ...made])
    setSelected(new Set(made.map((i) => i.id)))
    setToolState('select')
    stageRef.current?.focus({ preventScroll: true })
  }

  /** What was drawn with a tool: the tool stays for the next one, until Escape. */
  const addDrawn = (item: CanvasItem): void => {
    // A frame goes behind what it holds.
    actions.apply(item.type === 'frame' ? [item, ...actions.get()] : [...actions.get(), item])
    setSelected(new Set([item.id]))
  }

  const textLook = tools.text
  const placeAt = useRef<Point | null>(null)
  const takePlace = (): Point => {
    const p = placeAt.current ?? middle()
    placeAt.current = null
    return p
  }
  const addCard = (cardId: string, at: Point): void =>
    add([{ id: newId(), type: 'card', cardId, ...freeSpot(at, CARD_SIZE), ...CARD_SIZE }])
  const addChapter = (docId: string, at: Point): void =>
    add([{ id: newId(), type: 'chapter', docId, ...freeSpot(at, CHAPTER_SIZE), ...CHAPTER_SIZE }])
  /** Several at once: side by side, in rows. */
  const addChapters = (docIds: string[], at: Point): void => {
    if (docIds.length === 1) {
      addChapter(docIds[0], at)
      return
    }
    const { x, y } = freeSpot(at, CHAPTER_SIZE)
    const inRow = Math.ceil(Math.sqrt(docIds.length))
    add(
      docIds.map((docId, n) => ({
        id: newId(),
        type: 'chapter',
        docId,
        x: x + (n % inRow) * (CHAPTER_SIZE.w + GRID),
        y: y + Math.floor(n / inRow) * (CHAPTER_SIZE.h + GRID),
        ...CHAPTER_SIZE
      }))
    )
  }
  const addText = (at: Point, w = 260): void => {
    const item: CanvasItem = { id: newId(), type: 'text', ...textLook, x: at.x, y: at.y, w, h: textLook.fontSize * 1.4, doc: emptyRich() }
    actions.live([...actions.get(), item])
    setSelected(new Set([item.id]))
    setEditing({ id: item.id, kind: 'rich' })
  }
  const addNote = (at: Point): void => {
    const s = { w: 200, h: 160 }
    const item: CanvasItem = {
      id: newId(),
      type: 'note',
      ...textLook,
      fontSize: 16,
      color: 'ink',
      align: 'left',
      fill: tools.note.fill,
      x: at.x - s.w / 2,
      y: at.y - s.h / 2,
      ...s,
      doc: emptyRich()
    }
    actions.live([...actions.get(), item])
    setSelected(new Set([item.id]))
    setEditing({ id: item.id, kind: 'rich' })
  }
  const newCard = (kind: CardKind, name: string): void => {
    const at = takePlace()
    setPopup(null)
    openCardsDialog({ type: 'new', kind, name, workId, onCreated: (card) => addCard(card.id, at) })
  }

  const addPictures = async (files: File[], at: Point): Promise<void> => {
    const made: CanvasItem[] = []
    for (const file of files) {
      try {
        if (file.size > MAX_IMAGE_BYTES) throw new Error(t('main.errImageTooBig'))
        const saved = await window.api.project.saveImage(path, await preparePicture(file))
        const k = Math.min(1, 420 / Math.max(saved.width, saved.height))
        const s = { w: Math.max(16, Math.round(saved.width * k)), h: Math.max(16, Math.round(saved.height * k)) }
        const n = made.length * 28
        made.push({ id: newId(), type: 'image', src: saved.src, x: at.x - s.w / 2 + n, y: at.y - s.h / 2 + n, ...s })
      } catch (err) {
        setError(t('editor.imageFailed', { error: ipcErrorText(err) }))
      }
    }
    // The store takes nothing for a canvas of a project that was closed.
    if (made.length > 0) add(made)
  }
  const pickPictures = (): void => {
    const at = takePlace()
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/png,image/jpeg,image/gif,image/webp,image/bmp,image/svg+xml'
    input.multiple = true
    input.addEventListener('change', () => void addPictures([...(input.files ?? [])], at))
    input.click()
  }

  // --- Changing the selection ---

  /** Selected and not locked, as a set. */
  const free = (ids: ReadonlySet<string>): Set<string> =>
    new Set(actions.get().filter((i) => ids.has(i.id) && !i.locked).map((i) => i.id))

  const remove = (ids: ReadonlySet<string>): void => {
    const gone = free(ids)
    if (gone.size === 0) return
    actions.apply(actions.get().filter((i) => !gone.has(i.id)))
    setSelected(new Set())
  }
  /** Items to copy: with the arrows between them. */
  const toCopy = (ids: ReadonlySet<string>): CanvasItem[] =>
    actions.get().filter(
      (i) =>
        ids.has(i.id) ||
        (i.type === 'link' && 'item' in i.from && 'item' in i.to && ids.has(i.from.item) && ids.has(i.to.item))
    )
  const duplicate = (ids: ReadonlySet<string>): void => {
    const made = copyItems(toCopy(ids), 24, 24, newId)
    if (made.length > 0) add(made)
  }
  const pasteItems = (list: CanvasItem[], at: Point): void => {
    const box = union(list.map((i) => itemBounds(i, linkShapes(list))))
    if (!box) return
    const made = copyItems(list, at.x - box.x - box.w / 2, at.y - box.y - box.h / 2, newId)
    if (made.length > 0) add(made)
  }
  const patchItems = (ids: ReadonlySet<string>, change: (i: CanvasItem) => CanvasItem): void =>
    actions.apply(actions.get().map((i) => (ids.has(i.id) ? change(i) : i)))
  const groupItems = (ids: ReadonlySet<string>): void => {
    const group = newId()
    patchItems(ids, (i) => ({ ...i, group }))
  }
  const ungroup = (ids: ReadonlySet<string>): void => {
    // Nothing to take apart is no step of the history.
    if (!actions.get().some((i) => ids.has(i.id) && i.group)) return
    patchItems(ids, (i) => {
      const { group: _group, ...rest } = i
      return rest as CanvasItem
    })
  }
  const lock = (ids: ReadonlySet<string>, on: boolean): void => {
    patchItems(ids, (i) => {
      const { locked: _locked, ...rest } = i
      return (on ? { ...rest, locked: true } : rest) as CanvasItem
    })
    if (on) setSelected(new Set())
  }
  const nudge = (dx: number, dy: number): void => {
    const ids = free(movedWith(items, selected, links))
    if (ids.size > 0) actions.apply(actions.get().map((i) => (ids.has(i.id) ? moveItem(i, dx, dy) : i)))
  }
  const changeLook = (patch: Look): void => {
    const ids = live.current.selected
    actions.live(actions.get().map((i) => (ids.has(i.id) ? withLook(i, patch) : i)))
  }

  // --- The pointer ---

  const at = (e: { clientX: number; clientY: number }): Point => {
    const r = stageRef.current?.getBoundingClientRect()
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) }
  }
  const slack = (): number => SLACK / viewRef.current.z

  /** What an arrow drawn to a point would hold on to. */
  const anchorAt = (p: Point, except?: string): CanvasItem | null => {
    const all = live.current.items
    // From a card in a frame: the frame around it is not what the arrow is drawn to.
    const start = except ? byId.get(except) : undefined
    for (const frames of [false, true]) {
      for (let i = all.length - 1; i >= 0; i--) {
        const item = all[i]
        if (item.type === 'link' || item.id === except || (item.type === 'frame') !== frames) continue
        if (frames && start && contains(item, itemBounds(start, live.current.links))) continue
        if (item.type === 'stroke' ? hitItem(item, p, slack(), live.current.links) : inRect(p, item)) return item
      }
    }
    return null
  }

  const drawInk = (): void => {
    inkFrame.current = 0
    const g = gestureRef.current
    const { tool: brush } = live.current
    if (g?.type !== 'ink' || !isBrush(brush) || !inkRef.current) return
    inkRef.current.setAttribute('d', inkPath(g.points, { ...tools[brush], brush, simulate: g.simulate }))
  }

  const eraseTo = (from: Point, to: Point): void => {
    const radius = tools.eraser.size / 2 / viewRef.current.z
    let touched = false
    const next = actions.get().flatMap((i): CanvasItem[] => {
      if (i.locked) return [i]
      if (i.type === 'stroke') {
        const left = eraseStroke(i, from, to, radius, newId)
        if (!left) return [i]
        touched = true
        return tools.eraser.whole ? [] : left
      }
      // An arrow is one line and has no parts to leave.
      if (rubbed(i, from, to, radius, live.current.links)) {
        touched = true
        return []
      }
      return [i]
    })
    if (touched) actions.live(next)
  }

  const moveEraserMark = (p: Point | null): void => {
    const el = eraserRef.current
    if (!el) return
    el.style.display = p ? 'block' : 'none'
    if (p) el.style.transform = `translate(${p.x}px, ${p.y}px)`
  }

  const abortGesture = (): void => {
    const g = gestureRef.current
    if (!g) return
    if (g.type === 'move' || g.type === 'resize' || g.type === 'erase') actions.cancel()
    setGesture(null)
    setGuides([])
  }

  const onPointerDown = (e: React.PointerEvent): void => {
    const target = e.target as Element
    if (target.closest('.cv-rich__edit, .cv-label-input')) return
    if (e.button === 2 || !view || !ready) return
    e.preventDefault()
    const p = at(e)
    const w = toWorld(viewRef.current, p)
    if (editing) endEdit()
    stageRef.current?.focus({ preventScroll: true })
    setMenu(null)

    if (e.pointerType === 'touch') {
      touches.current.set(e.pointerId, p)
      if (touches.current.size === 2) {
        abortGesture()
        const [a, b] = [...touches.current.values()]
        pinch.current = {
          dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
          mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
          view: viewRef.current
        }
      }
      if (touches.current.size > 1) return
    } else if (e.pointerType === 'pen') penSeen.current = true
    // A second button, or a palm beside the pen: one thing at a time. But a
    // gesture whose release never came (the system took the pointer, a
    // screenshot tool opened) must not block the canvas.
    if (gestureRef.current) {
      if (stageRef.current?.hasPointerCapture(gesturePointer.current)) return
      abortGesture()
    }
    gesturePointer.current = e.pointerId
    gestureButtons.current = e.buttons
    pointer.current = { p, keys: e, wheel: false }
    stageRef.current?.setPointerCapture(e.pointerId)

    const palm = e.pointerType === 'touch' && penSeen.current
    if (e.button === 1 || spaceDown || tool === 'hand' || (palm && tool !== 'select')) {
      setGesture({ type: 'pan', start: p, view: viewRef.current })
      return
    }

    // The other end of a pen is an eraser (button 5).
    const erasing = tool === 'eraser' || (e.pointerType === 'pen' && (e.buttons & 32) !== 0)
    if (erasing) {
      setGesture({ type: 'erase', last: w })
      eraseTo(w, w)
      return
    }
    if (isBrush(tool)) {
      const simulate = e.pointerType !== 'pen' || !prefs.pressure
      setGesture({ type: 'ink', points: [[w.x, w.y, simulate ? 0.5 : e.pressure]], simulate, straight: false })
      inkFrame.current = requestAnimationFrame(drawInk)
      return
    }
    if (tool === 'note' || tool === 'text') {
      // A press on one that is there already: it is typed in, not covered.
      const there = itemAt(items, w, slack(), links, (i) => !i.locked, viewRef.current.z)
      if (there?.type === tool) {
        startEdit(there)
        return
      }
    }
    // What was drawn last is let go of by the next one.
    if (tool !== 'select') setSelected(new Set())
    if (tool === 'shape' || tool === 'frame' || tool === 'text') {
      setGesture({ type: 'draw', what: tool, start: w, end: w })
      return
    }
    if (tool === 'note') {
      addNote(w)
      return
    }
    if (tool === 'link') {
      const from = anchorAt(w)
      setGesture({ type: 'link', from: from ? { item: from.id } : w, to: w, target: null, start: w })
      return
    }

    // --- Select ---
    const handle = target.closest<HTMLElement>('[data-handle]')?.dataset.handle as Handle | undefined
    const box = selectionBox()
    if (handle && box) {
      const ids = free(movedWith(items, selected, links))
      const ratio = picked.length > 1 || picked[0]?.type === 'image'
      setGesture({ type: 'resize', start: w, handle, box, ids, from: items, ratio })
      return
    }
    const dot = target.closest<HTMLElement>('[data-dot]')
    if (dot && picked.length === 1) {
      setGesture({ type: 'link', from: { item: picked[0].id }, to: w, target: null, start: w })
      return
    }
    const end = target.closest<HTMLElement>('[data-end]')?.dataset.end as 'from' | 'to' | undefined
    if (end && picked.length === 1) {
      setGesture({ type: 'end', id: picked[0].id, side: end, to: w, target: null })
      return
    }

    let hit = itemAt(items, w, slack(), links, (i) => !i.locked, viewRef.current.z)
    // Selected things are taken anywhere in their box: an empty shape has only
    // its outline to be caught by otherwise. A click there lets them go.
    const inBox = !hit && !e.shiftKey && box !== null && inRect(w, box)
    if (inBox) hit = picked.find((i) => i.type !== 'link' && !i.locked) ?? null
    if (!hit) {
      const keep = e.shiftKey ? selected : new Set<string>()
      setSelected(keep)
      setGesture({ type: 'marquee', start: w, end: w, keep })
      return
    }
    const own = withGroups(items, new Set([hit.id]))
    let next: ReadonlySet<string> = selected
    let pick: Set<string> | null = null
    if (e.shiftKey) {
      const set = new Set(selected)
      const has = set.has(hit.id)
      for (const i of own) {
        if (has) set.delete(i)
        else set.add(i)
      }
      next = set
    } else if (!selected.has(hit.id)) next = own
    else pick = inBox ? new Set() : own
    setSelected(next)
    if (!next.has(hit.id)) return
    const ids = free(movedWith(items, next, links))
    const moving = items.filter((i) => ids.has(i.id))
    const bounds = union(moving.filter((i) => i.type !== 'link').map((i) => itemBounds(i, links))) ?? itemBounds(hit, links)
    const seen = seenRect()
    const others = items
      .filter((i) => !ids.has(i.id) && i.type !== 'link' && i.type !== 'stroke' && intersects(i, seen))
      .map((i) => itemBounds(i, links))
    setGesture({ type: 'move', start: w, ids, box: bounds, others, from: items, moved: false, pick })
  }

  const onPointerMove = (e: React.PointerEvent): void => {
    const p = at(e)
    const v = viewRef.current
    const w = toWorld(v, p)
    pointerRef.current = w
    if (tool === 'eraser') moveEraserMark(p)
    if (e.pointerType === 'touch' && touches.current.has(e.pointerId)) {
      touches.current.set(e.pointerId, p)
      const start = pinch.current
      if (start && touches.current.size === 2) {
        const [a, b] = [...touches.current.values()]
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
        const z = (start.view.z * Math.hypot(a.x - b.x, a.y - b.y)) / start.dist
        const next = zoomAt(start.view, start.mid, z)
        setView({ ...next, x: next.x + mid.x - start.mid.x, y: next.y + mid.y - start.mid.y })
        return
      }
    }
    const g = gestureRef.current
    if (!g || gesturePointer.current !== e.pointerId) return
    // Moving with nothing pressed: the release was missed.
    if (e.buttons === 0) {
      onPointerUp(e)
      return
    }
    const before = pointer.current?.p ?? p
    const wheel = e.pointerType === 'mouse' && (e.buttons & 4) !== 0
    pointer.current = { p, keys: { shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey }, wheel }
    if (g.type !== 'pan') {
      // The button was let go while the wheel is still pressed: what it did is
      // done, and the canvas goes on moving.
      if (e.pointerType === 'mouse' && (e.buttons & gestureButtons.current) === 0) {
        onPointerUp(e)
        if (wheel) setGesture({ type: 'pan', start: p, view: viewRef.current })
        return
      }
      // The wheel or Space pressed meanwhile: the canvas moves under what is
      // being done, which then goes on from the same place of it.
      if (wheel || spaceDown) {
        setView({ ...v, x: v.x + p.x - before.x, y: v.y + p.y - before.y })
        return
      }
    }
    goOn(g, p, e, e.nativeEvent)
  }

  /** Bring a gesture to where the pointer is on the canvas now. */
  const goOn = (g: Gesture, p: Point, e: Keys, native?: PointerEvent): void => {
    const v = viewRef.current
    const w = toWorld(v, p)
    const exact = e.ctrlKey || e.metaKey

    switch (g.type) {
      case 'pan':
        setView({ ...g.view, x: g.view.x + p.x - g.start.x, y: g.view.y + p.y - g.start.y })
        return
      case 'marquee': {
        const area = rectOf(g.start, w)
        const inside = items.filter((i) => {
          if (i.locked) return false
          const b = itemBounds(i, links)
          // A frame is picked when it is inside, not when the area is in it.
          return i.type === 'frame'
            ? b.x >= area.x && b.y >= area.y && b.x + b.w <= area.x + area.w && b.y + b.h <= area.y + area.h
            : intersects(b, area)
        })
        setSelected(withGroups(items, new Set([...g.keep, ...inside.map((i) => i.id)])))
        setGesture({ ...g, end: w })
        return
      }
      case 'move': {
        let dx = w.x - g.start.x
        let dy = w.y - g.start.y
        if (!g.moved && Math.hypot(dx, dy) * v.z < DRAG_START) return
        // Shift: only along one axis.
        if (e.shiftKey) {
          if (Math.abs(dx) > Math.abs(dy)) dy = 0
          else dx = 0
        }
        let lines: Guide[] = []
        if (!exact && prefs.snapGrid) {
          dx = Math.round((g.box.x + dx) / GRID) * GRID - g.box.x
          dy = Math.round((g.box.y + dy) / GRID) * GRID - g.box.y
        } else if (!exact && prefs.guides) {
          const snap = snapToBoxes({ ...g.box, x: g.box.x + dx, y: g.box.y + dy }, g.others, SLACK / v.z)
          dx += snap.dx
          dy += snap.dy
          lines = snap.guides
        }
        if (!g.moved) setGesture({ ...g, moved: true })
        setGuides(lines)
        actions.live(g.from.map((i) => (g.ids.has(i.id) ? moveItem(i, dx, dy) : i)))
        return
      }
      case 'resize': {
        let dx = w.x - g.start.x
        let dy = w.y - g.start.y
        if (!exact && prefs.snapGrid) {
          dx = Math.round(dx / GRID) * GRID
          dy = Math.round(dy / GRID) * GRID
        }
        const to = resizeRect(g.box, g.handle, dx, dy, g.ratio !== e.shiftKey)
        actions.live(g.from.map((i) => (g.ids.has(i.id) ? scaleItem(i, g.box, to) : i)))
        return
      }
      case 'ink': {
        // The pointer moves more often than the screen is drawn.
        const moves = native?.getCoalescedEvents?.() ?? []
        for (const m of moves.length > 0 ? moves : [native]) {
          // Without an event the canvas moved, not the pointer.
          const q = m ? toWorld(v, at(m)) : w
          const last = g.points[g.points.length - 1]
          if (Math.hypot(q.x - last[0], q.y - last[1]) * v.z < 0.7) continue
          g.points.push([q.x, q.y, g.simulate ? 0.5 : (m?.pressure ?? last[2])])
        }
        if (e.shiftKey) g.points.splice(1, g.points.length - 2)
        if (!inkFrame.current) inkFrame.current = requestAnimationFrame(drawInk)
        return
      }
      case 'erase':
        eraseTo(g.last, w)
        g.last = w
        return
      case 'draw': {
        let end = w
        if (e.shiftKey && g.what === 'shape') {
          const s = Math.max(Math.abs(w.x - g.start.x), Math.abs(w.y - g.start.y))
          end = { x: g.start.x + s * Math.sign(w.x - g.start.x || 1), y: g.start.y + s * Math.sign(w.y - g.start.y || 1) }
        }
        setGesture({ ...g, end })
        return
      }
      case 'link':
        setGesture({ ...g, to: w, target: anchorAt(w, 'item' in g.from ? g.from.item : undefined)?.id ?? null })
        return
      case 'end': {
        const link = byId.get(g.id) as LinkItem | undefined
        const other = link?.[g.side === 'from' ? 'to' : 'from']
        const target = anchorAt(w, other && 'item' in other ? other.item : undefined)
        setGesture({ ...g, to: w, target: target?.id ?? null })
      }
    }
  }

  /** The view changed under a still pointer: a gesture follows it. */
  const follow = (): void => {
    const g = gestureRef.current
    if (!g || !pointer.current) return
    const { p, keys } = pointer.current
    if (g.type === 'pan') setGesture({ ...g, start: p, view: viewRef.current })
    else goOn(g, p, keys)
  }
  followRef.current = follow

  // Dragged to an edge: the canvas moves on, so that a frame or an arrow can
  // be larger than the screen.
  const reaches = gesture !== null && EDGE_GESTURES.has(gesture.type)
  useEffect(() => {
    if (!reaches) return
    let frame = 0
    let last = performance.now()
    let since = 0
    // Begun at the edge itself: not before it has been left, or gone past.
    let armed = false
    const step = (time: number): void => {
      frame = requestAnimationFrame(step)
      const passed = Math.max(0, Math.min(50, time - last))
      last = time
      const el = stageRef.current
      const at0 = pointer.current
      if (!el || !at0) return
      const pull = (x: number, length: number): number =>
        x < EDGE ? Math.min(1, (EDGE - x) / EDGE) : x > length - EDGE ? -Math.min(1, (x - length + EDGE) / EDGE) : 0
      const x = pull(at0.p.x, el.clientWidth)
      const y = pull(at0.p.y, el.clientHeight)
      if ((x === 0 && y === 0) || Math.abs(x) === 1 || Math.abs(y) === 1) armed = true
      if (!armed || (x === 0 && y === 0) || at0.wheel || live.current.spaceDown) {
        since = 0
        return
      }
      since ||= time
      if (time - since < EDGE_DELAY) return
      const by = (EDGE_SPEED * passed) / 1000
      const v = viewRef.current
      setView({ ...v, x: v.x + x * by, y: v.y + y * by })
      followRef.current()
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [reaches, setView])

  const releaseTouch = (e: React.PointerEvent): boolean => {
    if (e.pointerType !== 'touch') return false
    touches.current.delete(e.pointerId)
    const pinched = pinch.current !== null
    if (touches.current.size === 0) pinch.current = null
    return pinched
  }

  const onPointerUp = (e: React.PointerEvent): void => {
    if (releaseTouch(e)) return
    const g = gestureRef.current
    if (!g || gesturePointer.current !== e.pointerId) return
    setGesture(null)
    setGuides([])
    const v = viewRef.current
    switch (g.type) {
      case 'move':
        if (g.moved) actions.commit()
        else if (g.pick && !e.shiftKey) setSelected(g.pick)
        return
      case 'resize':
      case 'erase':
        actions.commit()
        return
      case 'ink': {
        cancelAnimationFrame(inkFrame.current)
        inkFrame.current = 0
        if (!isBrush(tool)) return
        actions.apply([
          ...actions.get(),
          { id: newId(), type: 'stroke', brush: tool, ...tools[tool], ...strokeGeometry(g.points), simulate: g.simulate }
        ])
        return
      }
      case 'draw': {
        const r = rectOf(g.start, g.end)
        const clicked = Math.hypot(r.w, r.h) * v.z < DRAG_START * 2
        if (g.what === 'text') {
          addText(clicked ? { x: g.start.x, y: g.start.y - textLook.fontSize * 0.7 } : { x: r.x, y: r.y }, clicked ? undefined : Math.max(60, r.w))
          return
        }
        const size0 = g.what === 'frame' ? { w: 480, h: 320 } : { w: 160, h: 100 }
        const box = clicked ? { x: g.start.x - size0.w / 2, y: g.start.y - size0.h / 2, ...size0 } : r
        if (g.what === 'frame') addDrawn({ id: newId(), type: 'frame', title: '', color: 'gray', ...box })
        else {
          addDrawn({
            id: newId(),
            type: 'shape',
            ...textLook,
            fontSize: 16,
            color: 'ink',
            align: 'center',
            ...tools.shape,
            opacity: 1,
            ...box,
            doc: emptyRich()
          })
        }
        return
      }
      case 'link': {
        const to: LinkEnd = g.target ? { item: g.target } : g.to
        if (!g.target && Math.hypot(g.to.x - g.start.x, g.to.y - g.start.y) * v.z < DRAG_START * 3) return
        const link: CanvasItem = { id: newId(), type: 'link', x: 0, y: 0, w: 0, h: 0, from: g.from, to, label: '', ...tools.link }
        // Pulled from a selected item, without the tool.
        if (tool === 'link') addDrawn(link)
        else add([link])
        return
      }
      case 'end': {
        const to: LinkEnd = g.target ? { item: g.target } : g.to
        patchItems(new Set([g.id]), (i) => ({ ...i, [g.side]: to }) as CanvasItem)
      }
    }
  }

  /** The pointer is gone without a release: what it did so far is kept. */
  const onLostCapture = (e: React.PointerEvent): void => {
    if (!gestureRef.current || gesturePointer.current !== e.pointerId) return
    // The browser lets go of the mouse with any of its buttons, also when the
    // wheel was pressed only to move the canvas on the way.
    if (e.pointerType === 'mouse' && (e.buttons & gestureButtons.current) !== 0) {
      try {
        stageRef.current?.setPointerCapture(e.pointerId)
        return
      } catch {
        /* the pointer is gone after all */
      }
    }
    onPointerUp(e)
  }

  const onPointerCancel = (e: React.PointerEvent): void => {
    releaseTouch(e)
    abortGesture()
  }

  const onDoubleClick = (e: React.MouseEvent): void => {
    if (tool !== 'select' || !ready || (e.target as Element).closest('.cv-rich__edit, .cv-label-input, [data-handle], [data-dot]')) return
    const w = toWorld(viewRef.current, at(e))
    const hit = itemAt(items, w, slack(), links, (i) => !i.locked, viewRef.current.z)
    if (hit) openItem(hit)
    else addText({ x: w.x, y: w.y - textLook.fontSize * 0.7 })
  }

  const onContextMenu = (e: React.MouseEvent): void => {
    if ((e.target as Element).closest('.cv-rich__edit, .cv-label-input')) return
    e.preventDefault()
    if (!ready) return
    if (editing) endEdit()
    const w = toWorld(viewRef.current, at(e))
    // Locked items are reached this way only: to be unlocked.
    const hit = itemAt(items, w, slack(), links, undefined, viewRef.current.z)
    let ids: ReadonlySet<string> = new Set()
    if (hit) ids = selected.has(hit.id) ? selected : withGroups(items, new Set([hit.id]))
    setSelected(hit?.locked ? new Set() : ids)
    setMenu({ at: { x: e.clientX, y: e.clientY }, world: w, ids })
  }

  // --- Dropped, copied and pasted things ---

  const onDragOver = (e: React.DragEvent): void => {
    const { types } = e.dataTransfer
    if (!types.includes(NODE_DRAG) && !types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = types.includes(NODE_DRAG) ? 'move' : 'copy'
  }
  const onDrop = (e: React.DragEvent): void => {
    if (!ready) return
    const w = toWorld(viewRef.current, at(e))
    const docs = e.dataTransfer
      .getData(NODE_DRAG)
      .split('\n')
      .filter((nodeId) => treeIndex.nodeOf.get(nodeId)?.type === 'document')
    const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/'))
    if (docs.length > 0) {
      e.preventDefault()
      addChapters(docs, w)
    } else if (files.length > 0) {
      e.preventDefault()
      void addPictures(files, w)
    }
  }

  const copySelection = (): boolean => {
    const list = toCopy(live.current.selected)
    if (list.length === 0) return false
    copied = list
    copiedFrom = path
    return true
  }
  /** Copied items; cards, chapters and pictures of another project stay in it. */
  const ownItems = (raw: unknown, from: unknown): CanvasItem[] => {
    const list = sanitizeItems(raw)
    if (from === path) return list
    return dropLooseLinks(list.filter((i) => i.type !== 'card' && i.type !== 'chapter' && i.type !== 'image'))
  }
  const clipRef = useRef({ remove, pasteItems, addPictures, copySelection, middle, ownItems })
  clipRef.current = { remove, pasteItems, addPictures, copySelection, middle, ownItems }
  useEffect(() => {
    const onStage = (): boolean => document.activeElement === stageRef.current
    const onCopy = (e: ClipboardEvent): void => {
      if (!onStage() || !clipRef.current.copySelection()) return
      e.preventDefault()
      e.clipboardData?.setData(CLIP_TYPE, JSON.stringify({ from: copiedFrom, items: copied }))
      // As text elsewhere: what the texts say.
      const words = copied.flatMap((i) => ('doc' in i ? [richText(i.doc)] : [])).filter(Boolean)
      e.clipboardData?.setData('text/plain', words.join('\n\n'))
      if (e.type === 'cut') clipRef.current.remove(live.current.selected)
    }
    const onPaste = (e: ClipboardEvent): void => {
      if (!onStage() || !e.clipboardData) return
      e.preventDefault()
      const seen = pointerRef.current ?? clipRef.current.middle()
      const raw = e.clipboardData.getData(CLIP_TYPE)
      if (raw) {
        try {
          const { from, items: list } = JSON.parse(raw) as { from?: unknown; items?: unknown }
          clipRef.current.pasteItems(clipRef.current.ownItems(list, from), seen)
        } catch {
          /* not ours after all */
        }
        return
      }
      const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'))
      if (files.length > 0) {
        void clipRef.current.addPictures(files, seen)
        return
      }
      const text = e.clipboardData.getData('text/plain').trim().slice(0, 50_000)
      if (!text) return
      const { tools: s } = live.current
      clipRef.current.pasteItems(
        [{ id: newId(), type: 'text', ...s.text, x: 0, y: 0, w: 320, h: 40, doc: richFromText(text) }],
        seen
      )
    }
    document.addEventListener('copy', onCopy)
    document.addEventListener('cut', onCopy)
    document.addEventListener('paste', onPaste)
    return () => {
      document.removeEventListener('copy', onCopy)
      document.removeEventListener('cut', onCopy)
      document.removeEventListener('paste', onPaste)
    }
  }, [])

  // --- The keyboard ---

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.target !== stageRef.current || !ready) return
    const mod = e.ctrlKey || e.metaKey
    const done = (): void => {
      e.preventDefault()
      e.stopPropagation()
    }
    if (mod && !e.altKey) {
      if (e.code === 'KeyZ') {
        done()
        abortGesture()
        if (e.shiftKey) actions.redo()
        else actions.undo()
      } else if (e.code === 'KeyY' && !e.shiftKey) {
        done()
        actions.redo()
      } else if (e.code === 'KeyA' && !e.shiftKey) {
        done()
        setToolState('select')
        setSelected(new Set(items.filter((i) => !i.locked).map((i) => i.id)))
      } else if (e.code === 'KeyD' && !e.shiftKey) {
        done()
        duplicate(selected)
      } else if (e.code === 'KeyG') {
        done()
        if (e.shiftKey) ungroup(selected)
        else if (picked.length > 1) groupItems(selected)
      }
      return
    }
    if (e.altKey) return
    if (e.code === 'Space') {
      done()
      if (!e.repeat) setSpaceDown(true)
    } else if (e.key === 'Escape') {
      if (gestureRef.current) {
        done()
        abortGesture()
      } else if (tool !== 'select') {
        done()
        setTool('select')
      } else if (selected.size > 0) {
        done()
        setSelected(new Set())
      }
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      done()
      remove(selected)
    } else if (e.key === 'Enter' && picked.length === 1) {
      done()
      openItem(picked[0])
    } else if (e.key.startsWith('Arrow') && selected.size > 0) {
      done()
      const d = e.shiftKey ? 10 : 1
      nudge(e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0, e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0)
    } else if (e.shiftKey && e.code === 'Digit1') {
      done()
      fit()
    } else if (e.shiftKey && e.code === 'Digit0') {
      done()
      zoomTo(1)
    } else if (!e.shiftKey && (e.code === 'BracketLeft' || e.code === 'BracketRight')) {
      if (!isBrush(tool) && tool !== 'eraser') return
      done()
      const step = e.code === 'BracketLeft' ? -1 : 1
      changeTools(tool, { size: Math.max(1, Math.min(tool === 'eraser' ? 120 : 80, tools[tool].size + step * (tool === 'eraser' ? 4 : 1))) })
    } else if (!e.shiftKey && TOOL_KEYS[e.code]) {
      done()
      setTool(TOOL_KEYS[e.code])
    }
  }
  useEffect(() => {
    if (!spaceDown) return
    const up = (e: KeyboardEvent | FocusEvent): void => {
      if (!(e instanceof KeyboardEvent) || e.code === 'Space') setSpaceDown(false)
    }
    window.addEventListener('keyup', up)
    window.addEventListener('blur', up)
    return () => {
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', up)
    }
  }, [spaceDown])

  // --- What is shown ---

  const seenRect = (): Rect => {
    const a = toWorld(viewRef.current, { x: 0, y: 0 })
    return { x: a.x, y: a.y, w: size.w / viewRef.current.z, h: size.h / viewRef.current.z }
  }
  const selectionBox = (): Rect | null =>
    union(live.current.items.filter((i) => live.current.selected.has(i.id) && i.type !== 'link').map((i) => itemBounds(i, links)))

  const seen = view ? seenRect() : null
  // Only what is on screen, with a margin so that nothing pops up at the edge.
  const area = seen ? inflate(seen, Math.max(200, seen.w * 0.25)) : null
  const visible = area ? items.filter((i) => editing?.id === i.id || intersects(inflate(itemBounds(i, links), FRAME_TITLE_HEIGHT / Math.min(1, view?.z ?? 1)), area)) : []

  const toolBtn = (name: Tool, icon: IconName, hint?: string): JSX.Element => {
    const label = `${t(`canvas.tool.${name}`)} (${hint ?? toolKey(name)})`
    return (
      <button
        type="button"
        className={`cv-tool${tool === name && !popup ? ' is-active' : ''}`}
        title={label}
        aria-label={label}
        aria-pressed={tool === name}
        onClick={() => setTool(name)}
      >
        <Icon name={icon} size={18} stroke={1.8} />
      </button>
    )
  }
  const popupRef = useDismiss(popup === 'card' || popup === 'chapter', () => setPopup(null))
  const headRef = useDismiss(popup === 'settings', () => setPopup(null))
  const placed = useMemo(
    () => new Set(items.flatMap((i) => (i.type === 'card' ? [i.cardId] : i.type === 'chapter' ? [i.docId] : []))),
    [items]
  )

  const menuEntries = (): MenuEntry[] => {
    if (!menu) return []
    const { ids, world } = menu
    const list = items.filter((i) => ids.has(i.id))
    const one = list.length === 1 ? list[0] : null
    const key = (code: string, shift = false): string => formatShortcut({ code, shift })
    if (list.length === 0) {
      const put = (what: 'card' | 'chapter') => (): void => {
        placeAt.current = world
        setPopup(what)
      }
      return [
        ...(copied.length > 0 ? [{ label: t('canvas.paste'), hint: key('KeyV'), run: () => pasteItems(ownItems(copied, copiedFrom), world) }] : []),
        { label: t('canvas.addText'), run: () => addText(world) },
        { label: t('canvas.addNote'), run: () => addNote(world) },
        { label: t('canvas.addCard'), run: put('card') },
        { label: t('canvas.addChapter'), run: put('chapter') },
        {
          label: t('canvas.addPicture'),
          run: () => {
            placeAt.current = world
            pickPictures()
          }
        },
        'separator',
        ...relationsEntry(),
        { label: t('canvas.fit'), hint: 'Shift+1', run: () => fit() }
      ]
    }
    if (list.every((i) => i.locked)) return [{ label: t('canvas.unlock'), run: () => lock(ids, false) }]
    const opens = one && (one.type === 'card' || one.type === 'chapter')
    const grouped = list.some((i) => i.group)
    return [
      ...(opens
        ? [{ label: t(one.type === 'card' ? 'canvas.openCard' : 'canvas.openChapter'), hint: 'Enter', run: () => openItem(one) }]
        : one && ('doc' in one || one.type === 'link' || one.type === 'frame')
          ? [{ label: t(one.type === 'link' ? 'canvas.editLabel' : one.type === 'frame' ? 'tree.rename' : 'canvas.editText'), hint: 'Enter', run: () => startEdit(one) }]
          : []),
      { label: t('canvas.copy'), hint: key('KeyC'), run: () => void copySelection() },
      { label: t('canvas.duplicate'), hint: key('KeyD'), run: () => duplicate(ids) },
      ...relationsEntry(ids),
      'separator',
      { label: t('canvas.toFront'), run: () => actions.apply(reorder(actions.get(), ids, 'front')) },
      { label: t('canvas.toBack'), run: () => actions.apply(reorder(actions.get(), ids, 'back')) },
      ...(list.length > 1 && !(grouped && list.every((i) => i.group === list[0].group))
        ? [{ label: t('canvas.group'), hint: key('KeyG'), run: () => groupItems(ids) }]
        : []),
      ...(grouped ? [{ label: t('canvas.ungroup'), hint: key('KeyG', true), run: () => ungroup(ids) }] : []),
      { label: t('canvas.lock'), run: () => lock(ids, true) },
      'separator',
      { label: t('common.delete'), hint: 'Del', danger: true, run: () => remove(ids) }
    ]
  }

  const g = gesture
  const box = view && picked.length > 0 ? selectionBox() : null
  const boxOnScreen = box && view ? toScreen(view, box) : null
  const onlyLink = picked.length === 1 && picked[0].type === 'link' ? picked[0] : null
  const single = picked.length === 1 ? picked[0] : null
  // A text is as tall as its lines: only its width is the user's.
  const handles: Handle[] =
    editing || !box || picked.every((i) => i.locked)
      ? []
      : single?.type === 'text'
        ? ['e', 'w']
        : single && single.type !== 'image'
          ? ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
          : ['nw', 'ne', 'se', 'sw']
  const idle = !g
  const editItem = editing ? byId.get(editing.id) : undefined
  const target = g && (g.type === 'link' || g.type === 'end') && g.target ? byId.get(g.target) : undefined

  const sheets = items.flatMap((i) => (i.type === 'frame' && inkOn(i.color) ? [i] : []))
  /** White lines and letters on a white frame would not be seen. */
  const inkFor = (i: CanvasItem): string | undefined => {
    if (sheets.length === 0 || !['text', 'stroke', 'shape', 'link'].includes(i.type)) return undefined
    // A white shape stays white.
    if (i.type === 'shape' && i.fill === 'ink') return undefined
    const box = itemBounds(i, links)
    const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 }
    // The frame in front, of several.
    return inkOn(sheets.filter((f) => inRect(middle, f)).pop()?.color ?? null)
  }

  /** The line being drawn, or one whose end is being dragged. */
  const draftLink = (): JSX.Element | null => {
    if (!g || (g.type !== 'link' && g.type !== 'end')) return null
    const link = g.type === 'end' ? (byId.get(g.id) as LinkItem | undefined) : undefined
    const fixed = g.type === 'link' ? g.from : link?.[g.side === 'from' ? 'to' : 'from']
    if (!fixed) return null
    const rect = (e: LinkEnd): Rect => ('item' in e ? (byId.get(e.item) ?? { x: 0, y: 0, w: 0, h: 0 }) : { ...e, w: 0, h: 0 })
    const free0: Rect = target ?? { ...g.to, w: 0, h: 0 }
    const reversed = g.type === 'end' && g.side === 'from'
    const shape = linkShape(reversed ? free0 : rect(fixed), reversed ? rect(fixed) : free0, link?.curve ?? tools.link.curve)
    return <path d={shape.path} fill="none" stroke="var(--accent)" strokeWidth={2} strokeDasharray="6 4" />
  }

  const cursor = g && (g.type === 'pan' || spaceDown || pointer.current?.wheel) ? 'grabbing' : spaceDown || tool === 'hand' ? 'grab' : tool === 'select' ? 'default' : tool === 'eraser' ? 'none' : tool === 'text' ? 'text' : 'crosshair'
  const gridStep = view ? (view.z < 0.5 ? GRID * 4 : GRID) * view.z : GRID
  const title = findNodeTitle(manifest.tree, id) ?? ''

  return (
    <div className="canvas">
      <div className="canvas__bar" ref={headRef}>
        <CenterTabs />
        <CanvasName id={id} title={title} />
        <button type="button" className="cv-btn" title={t('fmt.undo')} aria-label={t('fmt.undo')} disabled={session.past.length === 0} onClick={actions.undo}>
          <Icon name="undo" size={15} />
        </button>
        <button type="button" className="cv-btn" title={t('fmt.redo')} aria-label={t('fmt.redo')} disabled={session.future.length === 0} onClick={actions.redo}>
          <Icon name="redo" size={15} />
        </button>
        {assistant && (
          <button type="button" className="cv-btn cv-btn--text" title={t('canvas.ai')} onClick={() => openCardsDialog({ type: 'collect', canvasId: id })}>
            <Icon name="sparkles" size={14} />
            {run?.state === 'running' ? t('collect.running', { done: run.done, total: run.total }) : <span className="canvas__bar-label">{t('canvas.ai')}</span>}
          </button>
        )}
        <button type="button" className="cv-btn cv-btn--text" title={t('canvas.cards')} onClick={() => openCardsDialog({ type: 'card', id: null })}>
          <Icon name="person" size={14} />
          <span className="canvas__bar-label">{t('canvas.cards')}</span>
        </button>
        <div className="cv-opt">
          <button type="button" className={`cv-btn${popup === 'settings' ? ' is-active' : ''}`} title={t('canvas.settings')} aria-label={t('canvas.settings')} aria-expanded={popup === 'settings'} onClick={() => setPopup(popup === 'settings' ? null : 'settings')}>
            <Icon name="sliders" size={15} />
          </button>
          {popup === 'settings' && (
            <div className="cv-pop cv-pop--right cv-settings">
              {(['grid', 'snapGrid', 'guides', 'minimap', 'wheelZoom', 'pressure'] as const).map((k) => (
                <label key={k} className="cv-settings__row">
                  <span>{t(`canvas.pref.${k}`)}</span>
                  <input type="checkbox" role="switch" className="switch" checked={prefs[k]} onChange={(e) => changeTools('prefs', { [k]: e.target.checked })} />
                </label>
              ))}
              <button
                type="button"
                className="cv-settings__kinds"
                title={relationsOf() === 'find' ? t('collect.relationsAbout') : t('collect.arrangeHint')}
                disabled={!relationsOf()}
                onClick={() => {
                  setPopup(null)
                  if (relationsOf() === 'find') findRelations()
                  else arrange()
                }}
              >
                {t(relationsOf() === 'find' ? 'canvas.findRelations' : 'canvas.arrange')}
              </button>
              <button
                type="button"
                className="cv-settings__kinds"
                onClick={() => {
                  setPopup(null)
                  openCardsDialog({ type: 'kinds' })
                }}
              >
                {t('kinds.title')}…
              </button>
            </div>
          )}
        </div>
      </div>

      {(error ?? notice) && (
        <div className={`canvas__error${error ? '' : ' canvas__error--notice'}`} role={error ? 'alert' : 'status'}>
          <span>{error ?? notice}</span>
          <button type="button" onClick={() => (error ? setError(null) : setNotice(null))} aria-label={t('common.close')}>
            <Icon name="x" />
          </button>
        </div>
      )}

      <div className="canvas__area">
        <div
          ref={stageRef}
          data-ready={ready || undefined}
          className={`canvas__stage${prefs.grid ? ' has-grid' : ''}`}
          style={{
            cursor,
            backgroundSize: `${gridStep}px ${gridStep}px`,
            backgroundPosition: view ? `${view.x}px ${view.y}px` : undefined
          }}
          tabIndex={0}
          role="application"
          aria-label={title}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onLostPointerCapture={onLostCapture}
          onPointerLeave={() => moveEraserMark(null)}
          onDoubleClick={onDoubleClick}
          onContextMenu={onContextMenu}
          onKeyDown={onKeyDown}
          onDragOver={onDragOver}
          onDrop={onDrop}
        >
          {view && (
            <div className="canvas__world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})`, '--zoom': view.z } as CSSProperties}>
              {visible.map((i) => (
                <ItemView
                  key={i.id}
                  item={i}
                  projectPath={path}
                  link={links.get(i.id)}
                  card={i.type === 'card' ? (cardById.get(i.cardId) ?? null) : null}
                  kind={i.type === 'card' ? (cards.kinds[cardById.get(i.cardId)?.kind ?? 'character'] ?? null) : null}
                  chapter={i.type === 'chapter' ? (chapters.get(i.docId) ?? null) : null}
                  editing={editing?.id === i.id}
                  events={events}
                  ink={inkFor(i)}
                />
              ))}
              {g?.type === 'ink' && isBrush(tool) && (
                <svg className="cv-svg" aria-hidden="true">
                  <path ref={inkRef} fill={inkColor(tools[tool].color)} opacity={tools[tool].opacity} />
                </svg>
              )}
              {editing?.kind === 'label' && editItem && (editItem.type === 'link' || editItem.type === 'frame') && (
                <LabelInput
                  key={editItem.id}
                  at={editItem.type === 'frame' ? { x: editItem.x, y: editItem.y - FRAME_TITLE_HEIGHT } : (links.get(editItem.id)?.middle ?? { x: 0, y: 0 })}
                  centered={editItem.type === 'link'}
                  value={editItem.type === 'link' ? editItem.label : editItem.title}
                  placeholder={t(editItem.type === 'link' ? 'canvas.labelHint' : 'canvas.frame')}
                  onChange={(text) =>
                    actions.live(
                      actions.get().map((i) => {
                        if (i.id !== editItem.id) return i
                        return i.type === 'link' ? { ...i, label: text } : i.type === 'frame' ? { ...i, title: text } : i
                      })
                    )
                  }
                  onDone={endEdit}
                />
              )}
            </div>
          )}

          {/* Marks over the canvas, in screen pixels at any zoom. */}
          {view && (
            <svg className="canvas__marks" aria-hidden="true">
              <g transform={`translate(${view.x} ${view.y}) scale(${view.z})`}>{draftLink()}</g>
              {picked.length > 1 &&
                picked.map((i) => {
                  if (i.type === 'link') return null
                  const r = toScreen(view, itemBounds(i, links))
                  return <rect key={i.id} className="canvas__mark-one" x={r.x} y={r.y} width={r.w} height={r.h} />
                })}
              {boxOnScreen && <rect className="canvas__mark" x={boxOnScreen.x - 3} y={boxOnScreen.y - 3} width={boxOnScreen.w + 6} height={boxOnScreen.h + 6} />}
              {target &&
                (() => {
                  const r = toScreen(view, itemBounds(target, links))
                  return <rect className="canvas__mark-target" x={r.x - 4} y={r.y - 4} width={r.w + 8} height={r.h + 8} rx={6} />
                })()}
              {picked.map((i) => {
                const shape = i.type === 'link' ? links.get(i.id) : undefined
                return shape ? (
                  <path key={i.id} className="canvas__mark-link" d={shape.path} transform={`translate(${view.x} ${view.y}) scale(${view.z})`} vectorEffect="non-scaling-stroke" />
                ) : null
              })}
              {guides.map((l) =>
                l.axis === 'x' ? (
                  <line key="x" className="canvas__guide" x1={l.at * view.z + view.x} x2={l.at * view.z + view.x} y1={l.from * view.z + view.y} y2={l.to * view.z + view.y} />
                ) : (
                  <line key="y" className="canvas__guide" y1={l.at * view.z + view.y} y2={l.at * view.z + view.y} x1={l.from * view.z + view.x} x2={l.to * view.z + view.x} />
                )
              )}
              {g && (g.type === 'marquee' || (g.type === 'draw' && g.what !== 'shape')) &&
                (() => {
                  const r = toScreen(view, rectOf(g.start, g.end))
                  return <rect className="canvas__marquee" x={r.x} y={r.y} width={r.w} height={r.h} />
                })()}
              {g?.type === 'draw' && g.what === 'shape' &&
                (() => {
                  const r = toScreen(view, rectOf(g.start, g.end))
                  return tools.shape.shape === 'ellipse' ? (
                    <ellipse className="canvas__marquee" cx={r.x + r.w / 2} cy={r.y + r.h / 2} rx={r.w / 2} ry={r.h / 2} />
                  ) : (
                    <rect className="canvas__marquee" x={r.x} y={r.y} width={r.w} height={r.h} />
                  )
                })()}
            </svg>
          )}
          {idle && boxOnScreen && tool === 'select' &&
            handles.map((h) => (
              <span
                key={h}
                className={`canvas__handle canvas__handle--${h}`}
                data-handle={h}
                style={{
                  left: h.includes('w') ? boxOnScreen.x - 3 : h.includes('e') ? boxOnScreen.x + boxOnScreen.w + 3 : boxOnScreen.x + boxOnScreen.w / 2,
                  top: h.includes('n') ? boxOnScreen.y - 3 : h.includes('s') ? boxOnScreen.y + boxOnScreen.h + 3 : boxOnScreen.y + boxOnScreen.h / 2
                }}
              />
            ))}
          {idle && !editing && boxOnScreen && single && tool === 'select' && single.type !== 'stroke' && single.type !== 'frame' &&
            (['left', 'right', 'top', 'bottom'] as const).map((s) => (
              <span
                key={s}
                className="canvas__dot"
                data-dot={s}
                title={t('canvas.dragLink')}
                style={{
                  left: s === 'left' ? boxOnScreen.x - 20 : s === 'right' ? boxOnScreen.x + boxOnScreen.w + 20 : boxOnScreen.x + boxOnScreen.w / 2,
                  top: s === 'top' ? boxOnScreen.y - 20 : s === 'bottom' ? boxOnScreen.y + boxOnScreen.h + 20 : boxOnScreen.y + boxOnScreen.h / 2
                }}
              />
            ))}
          {idle && !editing && view && onlyLink && tool === 'select' &&
            (['from', 'to'] as const).map((side) => {
              const shape = links.get(onlyLink.id)
              if (!shape) return null
              const q = side === 'from' ? shape.start : shape.end
              return <span key={side} className="canvas__handle canvas__handle--end" data-end={side} style={{ left: q.x * view.z + view.x, top: q.y * view.z + view.y }} />
            })}
          {tool === 'eraser' && <div ref={eraserRef} className="canvas__eraser" style={{ width: tools.eraser.size, height: tools.eraser.size, margin: -tools.eraser.size / 2 }} />}
        </div>

        {session.error !== null && (
          <div className="canvas__message">
            <p>{t('canvas.loadError', { error: ipcErrorText(session.error) })}</p>
          </div>
        )}
        {ready && items.length === 0 && tool === 'select' && !g && <div className="canvas__hint">{t('canvas.emptyHint')}</div>}

        {ready && (
          <div className="canvas__tools" role="toolbar" aria-orientation="vertical" aria-label={t('canvas.tools')} ref={popupRef} onMouseDown={(e) => {
            if (!(e.target as Element).closest('input')) e.preventDefault()
          }}>
            {toolBtn('select', 'cursor')}
            {toolBtn('hand', 'hand', `H, ${t('canvas.space')}`)}
            <span className="cv-tool-sep" />
            {toolBtn('pen', 'brush')}
            {toolBtn('pencil', 'pencil')}
            {toolBtn('marker', 'marker')}
            {toolBtn('eraser', 'eraser')}
            <span className="cv-tool-sep" />
            {toolBtn('text', 'text')}
            {toolBtn('note', 'note')}
            {toolBtn('shape', tools.shape.shape)}
            {toolBtn('link', 'link')}
            {toolBtn('frame', 'frame')}
            <span className="cv-tool-sep" />
            {(['card', 'chapter'] as const).map((what) => {
              const label = t(what === 'card' ? 'canvas.addCard' : 'canvas.addChapter')
              return (
                <button key={what} type="button" className={`cv-tool${popup === what ? ' is-active' : ''}`} title={label} aria-label={label} aria-expanded={popup === what} onClick={() => {
                  placeAt.current = null
                  endEdit()
                  setPopup(popup === what ? null : what)
                }}>
                  <Icon name={what === 'card' ? 'person' : 'file'} size={18} stroke={1.8} />
                </button>
              )
            })}
            <button type="button" className="cv-tool" title={t('canvas.addPicture')} aria-label={t('canvas.addPicture')} onClick={() => {
              placeAt.current = null
              endEdit()
              pickPictures()
            }}>
              <Icon name="image" size={18} stroke={1.8} />
            </button>
            {(popup === 'card' || popup === 'chapter') && (
              <Picker
                key={popup}
                what={popup}
                manifest={manifest}
                workId={workId}
                placed={placed}
                onPick={(pickedId) => {
                  const p = takePlace()
                  setPopup(null)
                  if (popup === 'card') addCard(pickedId, p)
                  else addChapter(pickedId, p)
                }}
                onNew={newCard}
              />
            )}
          </div>
        )}

        {ready && (
          <Options
            tool={tool}
            tools={tools}
            changeTools={changeTools}
            items={picked}
            textEditor={textEditor}
            onLook={changeLook}
            onEnd={() => {
              // A text being typed is one step with its look.
              if (!editing) actions.commit()
            }}
            onMark={(mark, on) => patchItems(selected, (i) => ('doc' in i ? { ...i, doc: markAll(i.doc, mark, on) } : i))}
            onArrange={(as) => {
              actions.apply(arranged(as))
              if (as === 'links' || as === 'grid' || as === 'row' || as === 'column') window.setTimeout(() => fitRef.current(), 50)
            }}
            canArrange={(as) =>
              as === 'links' && relationsOf(selected) !== 'arrange'
                ? false
                : // Many things are not arranged beforehand just to know that.
                  (as === 'links' && selected.size > 60) || changes(actions.get(), arranged(as))
            }
            onFindRelations={relationsOf(selected) === 'find' ? findRelations : null}
            onOpen={() => single && openItem(single)}
            menuOpen={menu?.opener !== undefined}
            onMenu={(p, opener) => setMenu(menu?.opener ? null : { at: p, world: middle(), ids: selected, opener })}
            onDelete={() => remove(selected)}
          />
        )}

        {prefs.minimap && seen && items.length > 0 && (
          <Minimap items={items} links={links} seen={seen} onGo={(c) => setView({ ...viewRef.current, x: size.w / 2 - c.x * viewRef.current.z, y: size.h / 2 - c.y * viewRef.current.z })} />
        )}
      </div>

      <footer className="canvas__status">
        <span>{t('canvas.count', { n: items.length })}</span>
        <span className={`canvas__save is-${session.save}`}>
          {t(session.save === 'saving' ? 'editor.statusSaving' : session.save === 'error' ? 'editor.statusError' : 'editor.statusSaved')}
        </span>
        <span className="canvas__zoom">
          <button type="button" onClick={() => zoomBy(1 / 1.25)} title={t('canvas.zoomOut')} aria-label={t('canvas.zoomOut')}>
            <Icon name="minus" size={13} />
          </button>
          <button type="button" className="canvas__zoom-value" onClick={() => zoomTo(1)} title={`${t('canvas.zoomReset')} (Shift+0)`}>
            {Math.round((view?.z ?? 1) * 100)}%
          </button>
          <button type="button" onClick={() => zoomBy(1.25)} title={t('canvas.zoomIn')} aria-label={t('canvas.zoomIn')}>
            <Icon name="plus" size={13} />
          </button>
          <button type="button" className="canvas__fit" onClick={() => fit()} title={`${t('canvas.fit')} (Shift+1)`}>
            {t('canvas.fitShort')}
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={toggleFocus}
            title={focusMode ? t('editor.exitFocus') : `${t('editor.focusTitle')} (${formatShortcut({ code: 'KeyD', shift: true })})`}
            aria-label={focusMode ? t('editor.exitFocus') : t('editor.focusTitle')}
          >
            <Icon name={focusMode ? 'minimize' : 'maximize'} size={13} />
          </button>
        </span>
      </footer>

      {menu && <ContextMenu at={menu.at} entries={menuEntries()} opener={menu.opener} onClose={() => setMenu(null)} />}
    </div>
  )
}

function LabelInput({
  at,
  centered,
  value,
  placeholder,
  onChange,
  onDone
}: {
  at: Point
  centered: boolean
  value: string
  placeholder: string
  onChange: (text: string) => void
  onDone: () => void
}): JSX.Element {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    ref.current?.focus({ preventScroll: true })
    ref.current?.select()
  }, [])
  return (
    <input
      ref={ref}
      className={`cv-label-input${centered ? ' is-centered' : ''}`}
      style={{ left: at.x, top: at.y }}
      value={value}
      maxLength={300}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault()
          onDone()
        }
      }}
    />
  )
}
