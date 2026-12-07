import { useEffect, useMemo, useRef, useState } from 'react'
import type { TreeNode } from '@shared/project-types'
import { useProject, useUi, type PaletteMode } from '@renderer/store'
import { useT } from '@renderer/lib/i18n'
import { formatShortcut, useCommands } from './commands'
import './palette.css'
import { Icon } from '@renderer/components/common/Icon'
import { useFrameDim } from '@renderer/lib/frame-dim'

interface Item {
  id: string
  title: string
  /** Second line / right side: shortcut or the chapter's folder path. */
  detail?: string
  hint?: string
  active?: boolean
  run: () => void
}

/**
 * How well `query` matches `text`: a substring beats a scattered match,
 * earlier beats later. null — no match.
 */
function score(text: string, query: string): number | null {
  if (!query) return 0
  const hay = text.toLowerCase()
  const needle = query.toLowerCase()
  const at = hay.indexOf(needle)
  if (at !== -1) return at === 0 ? 0 : 1 + at / 1000
  // Otherwise every character of the query, in order ("ch12" → "Chapter 12").
  let from = 0
  let gaps = 0
  for (const ch of needle) {
    const i = hay.indexOf(ch, from)
    if (i === -1) return null
    gaps += i - from
    from = i + 1
  }
  return 10 + gaps / 100
}

/** Documents with the path of folders above them. */
function documentsWithPath(tree: TreeNode[]): Array<{ id: string; title: string; path: string }> {
  const out: Array<{ id: string; title: string; path: string }> = []
  const walk = (nodes: TreeNode[], path: string[]): void => {
    for (const n of nodes) {
      if (n.type === 'document') out.push({ id: n.id, title: n.title, path: path.join(' / ') })
      if (n.children.length > 0) walk(n.children, n.type === 'folder' ? [...path, n.title] : path)
    }
  }
  walk(tree, [])
  return out
}

/** Command palette (Ctrl+P) and chapter switcher (Ctrl+O). */
export function Palette({ mode: initialMode }: { mode: PaletteMode }): JSX.Element {
  // The OS-drawn window frame cannot be covered by the backdrop: darken it too.
  useFrameDim(true, 0.32)
  const t = useT()
  const { closePalette } = useUi()
  const { manifest, activeDocId, selectDocument } = useProject()
  const commands = useCommands()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  // In the chapter switcher, a leading ">" switches to commands (as in VS Code).
  const mode: PaletteMode = initialMode === 'files' && query.startsWith('>') ? 'commands' : initialMode
  const q = (initialMode === 'files' && mode === 'commands' ? query.slice(1) : query).trim()

  useEffect(() => inputRef.current?.focus(), [])

  const items = useMemo<Item[]>(() => {
    let all: Item[]
    if (mode === 'files') {
      all = documentsWithPath(manifest?.tree ?? []).map((d) => ({
        id: d.id,
        title: d.title,
        detail: d.path,
        active: d.id === activeDocId,
        run: () => selectDocument(d.id)
      }))
    } else {
      all = commands
        .filter((c) => c.enabled && c.id !== 'palette.commands')
        .map((c) => ({
          id: c.id,
          title: c.title,
          hint: c.keys ? formatShortcut(c.keys) : undefined,
          run: c.run
        }))
    }
    if (!q) return all
    return all
      .map((item) => ({ item, s: score(`${item.title} ${item.detail ?? ''}`, q) }))
      .filter((x): x is { item: Item; s: number } => x.s !== null)
      .sort((a, b) => a.s - b.s)
      .map((x) => x.item)
  }, [mode, q, manifest, activeDocId, selectDocument, commands])

  useEffect(() => setSelected(0), [q, mode])

  // Keep the highlighted row in view.
  useEffect(() => {
    listRef.current?.querySelector('.palette__item.is-selected')?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const runItem = (item: Item | undefined): void => {
    if (!item) return
    closePalette()
    item.run()
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      closePalette()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelected((i) => (items.length === 0 ? 0 : (i + 1) % items.length))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelected((i) => (items.length === 0 ? 0 : (i - 1 + items.length) % items.length))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      runItem(items[selected])
    }
  }

  return (
    <div className="palette__backdrop" onMouseDown={closePalette}>
      <div
        className="palette"
        role="dialog"
        aria-label={mode === 'files' ? t('palette.filesTitle') : t('palette.commandsTitle')}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <input
          ref={inputRef}
          className="palette__input"
          value={query}
          placeholder={mode === 'files' ? t('palette.filesPlaceholder') : t('palette.commandsPlaceholder')}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          spellCheck={false}
        />
        <ul className="palette__list" ref={listRef} role="listbox">
          {items.length === 0 && <li className="palette__empty">{t('palette.nothing')}</li>}
          {items.map((item, i) => (
            <li
              key={item.id}
              role="option"
              aria-selected={i === selected}
              className={`palette__item${i === selected ? ' is-selected' : ''}`}
              onMouseMove={() => setSelected(i)}
              onClick={() => runItem(item)}
            >
              <span className="palette__text">
                <span className={`palette__title${item.active ? ' is-active' : ''}`}>{item.title}</span>
                {item.detail && <span className="palette__detail">{item.detail}</span>}
              </span>
              {item.hint && <kbd className="palette__kbd">{item.hint}</kbd>}
            </li>
          ))}
        </ul>
        <div className="palette__footer">
          <span>
            <kbd className="palette__key">
              <Icon name="arrowUp" size={11} />
            </kbd>
            <kbd className="palette__key">
              <Icon name="arrowDown" size={11} />
            </kbd>
            {t('palette.navigate')}
          </span>
          <span>
            <kbd className="palette__key">
              <Icon name="enter" size={11} />
            </kbd>
            {t('palette.open')}
          </span>
          <span>
            <kbd className="palette__key">Esc</kbd>
            {t('palette.close')}
          </span>
          {initialMode === 'files' && (
            <span>
              <kbd className="palette__key">&gt;</kbd>
              {t('palette.toCommands')}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
