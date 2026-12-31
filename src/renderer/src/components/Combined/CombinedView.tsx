import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createDocument, getSchema } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { generateHTML } from '@tiptap/html'
import { setImageContext } from '@renderer/components/Editor/image'
import { createEmptyDocument, type DocumentContent, type ProjectStats } from '@shared/project-types'
import { countDocument } from '@shared/document-text'
import { useProject } from '@renderer/store'
import { collectDocuments, documentsIn, findNode } from '@renderer/lib/tree'
import { readChapter } from '@renderer/lib/chapter-io'
import { ipcErrorText } from '@renderer/lib/ipc-error'
import { onZoomWheel, zoomKey } from '@renderer/lib/zoom-input'
import { ZOOM_STEP, clampZoom } from '../Editor/use-zoom'
import { editorExtensions } from '../Editor/extensions'
import { useT } from '@renderer/lib/i18n'
import { FindFields } from '../Editor/FindFields'
import { ScrollMarks } from '../Editor/ScrollMarks'
import { useFindKeys } from '../Editor/find-options'
import { formatShortcut } from '@renderer/components/Palette/commands'
import { TextMap } from './TextMap'
import { useCombinedFind } from './use-find'
import './combined.css'
import { Icon } from '@renderer/components/common/Icon'
import { pageClass } from '@renderer/components/Editor/page-class'

const ZOOM_KEY = 'book-editor.combinedZoom'
const MAP_KEY = 'book-editor.combinedMap'

/**
 * Zoom of the pages: Ctrl and the wheel, or the keys. The paragraph under the
 * pointer (in the middle, for the keys) stays where it is.
 */
function usePageZoom(scrollRef: React.RefObject<HTMLDivElement>): { zoom: number; to: (zoom: number) => void } {
  const [zoom, setZoom] = useState(() => clampZoom(Number(localStorage.getItem(ZOOM_KEY)) || 1))
  const target = useRef(zoom)
  const held = useRef<{ el: Element; share: number; y: number } | null>(null)

  const to = useCallback(
    (next: number, y?: number) => {
      const scroll = scrollRef.current
      const value = clampZoom(next)
      if (!scroll || value === target.current) return
      if (!held.current) {
        const area = scroll.getBoundingClientRect()
        const at = y ?? (area.top + area.bottom) / 2
        const blocks = [...scroll.querySelectorAll('.editor__doc-title, .editor__prose > *')]
        const el = blocks.find((b) => b.getBoundingClientRect().bottom >= at)
        const r = el?.getBoundingClientRect()
        if (el && r) held.current = { el, share: (at - r.top) / (r.height || 1), y: at }
      }
      target.current = value
      localStorage.setItem(ZOOM_KEY, String(value))
      setZoom(value)
    },
    [scrollRef]
  )

  useLayoutEffect(() => {
    const scroll = scrollRef.current
    const h = held.current
    held.current = null
    if (!scroll || !h) return
    const r = h.el.getBoundingClientRect()
    scroll.scrollTop += r.top + r.height * h.share - h.y
  }, [scrollRef, zoom])

  useEffect(() => {
    const scroll = scrollRef.current
    const off = scroll && onZoomWheel(scroll, (step, e) => to(target.current + step * ZOOM_STEP, e.clientY))
    const onKey = (e: KeyboardEvent): void => {
      const step = e.defaultPrevented ? null : zoomKey(e)
      if (step === null) return
      e.preventDefault()
      to(step === 'reset' ? 1 : target.current + step * ZOOM_STEP)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      off?.()
      window.removeEventListener('keydown', onKey)
    }
  }, [scrollRef, to])

  return { zoom, to }
}

interface Shown {
  id: string
  title: string
  html: string
  count: ProjectStats
  /** The text as the editor has it, for find and replace; null when it cannot be read. */
  doc: PMNode | null
  /** Why there is no text. */
  failed?: string
}

const schema = getSchema(editorExtensions)

function parse(content: DocumentContent): PMNode | null {
  try {
    return createDocument(content, schema)
  } catch {
    return null
  }
}

function render(content: DocumentContent): string {
  try {
    return generateHTML(content, editorExtensions)
  } catch {
    return ''
  }
}

const shown = ({ id, title }: { id: string; title: string }, content: DocumentContent): Shown => ({
  id,
  title,
  html: render(content),
  count: countDocument(content),
  doc: parse(content)
})

/**
 * Combined view of all chapters, one folder or the picked ones as a single
 * page. Not typed in, but words can be found and replaced in all of them.
 */
export function CombinedView(): JSX.Element {
  const t = useT()
  const { projectPath, manifest, combinedScope, closeCombined, bumpDocVersion } = useProject()
  const [reload, setReload] = useState(0)
  const [items, setItems] = useState<Shown[]>([])
  const scrollRef = useRef<HTMLDivElement>(null)
  const { zoom, to: zoomTo } = usePageZoom(scrollRef)
  const [withMap, setWithMap] = useState(() => localStorage.getItem(MAP_KEY) !== 'off')
  const toggleMap = (): void => {
    localStorage.setItem(MAP_KEY, withMap ? 'off' : 'on')
    setWithMap(!withMap)
  }

  const settings = manifest?.settings

  const scopeTitle = useMemo(() => {
    if (!manifest || !combinedScope) return ''
    if (combinedScope.type === 'folder') return findNode(manifest.tree, combinedScope.id)?.title ?? ''
    if (combinedScope.type === 'picked') {
      return t('stats.chapters', { n: documentsIn(manifest.tree, new Set(combinedScope.ids)).length })
    }
    return manifest.title
  }, [manifest, combinedScope, t])

  useEffect(() => {
    if (!projectPath || !manifest || !combinedScope) return
    // Pictures render as URLs of this project.
    setImageContext({ projectPath })
    const docs =
      combinedScope.type === 'all'
        ? collectDocuments(manifest.tree)
        : combinedScope.type === 'picked'
          ? documentsIn(manifest.tree, new Set(combinedScope.ids))
          : (() => {
            const node = findNode(manifest.tree, combinedScope.id)
            return node ? collectDocuments(node.children) : []
          })()

    let cancelled = false
    Promise.all(
      docs.map(async (d) => {
        const content = await readChapter(projectPath, d.id).catch((err: unknown) => ipcErrorText(err))
        if (typeof content === 'string') {
          return { id: d.id, title: d.title, html: '', count: { words: 0, chars: 0 }, doc: null, failed: content }
        }
        return shown(d, content ?? createEmptyDocument())
      })
    ).then((res) => {
      if (!cancelled) setItems(res)
    })
    return () => {
      cancelled = true
    }
  }, [projectPath, manifest, combinedScope, reload])

  const find = useCombinedFind({
    projectPath,
    chapters: items,
    scrollRef,
    read: async (id) => parse((projectPath && (await readChapter(projectPath, id))) || createEmptyDocument()),
    onChanged: (docs) => {
      setItems((list) =>
        list.map((it) => {
          const doc = docs.get(it.id)
          if (!doc) return it
          const content = doc.toJSON() as DocumentContent
          return { ...it, doc, html: render(content), count: countDocument(content) }
        })
      )
      bumpDocVersion()
    },
    onStale: () => setReload((n) => n + 1)
  })
  useFindKeys({
    active: true,
    open: find.open,
    onCall: find.show,
    onClose: find.hide,
    text: () => scrollRef.current
  })
  const findRef = useRef(find)
  findRef.current = find
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return
      if (e.code === 'KeyZ' && findRef.current.last) {
        // In a field, or in the notes beside, it undoes the typing.
        const el = document.activeElement
        if (el instanceof HTMLElement && (el.isContentEditable || el.matches('input, textarea'))) return
        e.preventDefault()
        findRef.current.undo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const pageStyle = settings
    ? ({
        maxWidth: settings.editorWidth * zoom,
        fontFamily: settings.fontFamily,
        fontSize: settings.fontSize * zoom,
        lineHeight: settings.lineHeight,
        '--page-zoom': zoom
      } as CSSProperties)
    : {}
  const total = (of: keyof ProjectStats): number => items.reduce((n, it) => n + it.count[of], 0)

  return (
    <div className="combined">
      <div className="combined__bar">
        <span className="combined__title">
          <span className="combined__crumb">{t('combined.title')}</span>
          <Icon name="chevronRight" size={12} className="combined__crumb-sep" />
          <span className="combined__crumb-current">{scopeTitle}</span>
        </span>
        <button
          type="button"
          className={`combined__tool${find.open ? ' is-active' : ''}`}
          aria-pressed={find.open}
          aria-label={t('search.tab')}
          title={`${t('search.tab')} (${formatShortcut({ code: 'KeyF' })})`}
          onClick={find.open ? find.hide : () => find.show()}
        >
          <Icon name="search" />
        </button>
        <button
          type="button"
          className={`combined__tool combined__map-btn${withMap ? ' is-active' : ''}`}
          aria-pressed={withMap}
          aria-label={t('combined.map')}
          title={t('combined.map')}
          onClick={toggleMap}
        >
          <Icon name="textMap" />
        </button>
        <button type="button" className="combined__close" aria-label={t('combined.close')} onClick={closeCombined}>
          <Icon name="x" size={13} />
          <span className="combined__close-label">{t('combined.close')}</span>
        </button>
      </div>
      {find.open && (
        <FindFields
          query={find.query}
          {...find.options}
          call={find.call}
          onSearch={find.search}
          total={find.total}
          current={find.current}
          onNext={() => find.go(1)}
          onPrev={() => find.go(-1)}
          onReplace={(replacement) => find.replace(replacement, false)}
          onReplaceAll={(replacement) => find.replace(replacement, true)}
          onClose={find.hide}
          busy={find.busy}
        >
          {find.nothing && (
            <div className="find__done find__none" role="status">
              {t('find.none')}
            </div>
          )}
          {find.saveFailed && (
            <div className="find__done is-error" role="alert">
              {t('editor.statusError')}
            </div>
          )}
          {find.last && (
            <div className="find__done" role="status">
              {t('find.replaced', { n: find.last.count, docs: find.last.chapters })}
              <button type="button" className="find__btn" disabled={find.busy} onClick={find.undo}>
                {t('fmt.undo')}
              </button>
            </div>
          )}
        </FindFields>
      )}
      <div className="combined__body">
        <div className={`combined__scroll${withMap && items.length > 0 ? ' has-map' : ''}`} ref={scrollRef}>
          {items.length === 0 ? (
            <div className="combined__empty">{t('combined.empty')}</div>
          ) : (
            // One continuous page with all chapters in a row.
            <article className={`${settings ? pageClass(settings) : 'editor__page'} combined__page`} style={pageStyle}>
              {items.map((it, i) => (
                <section key={it.id} className={`combined__chapter${i > 0 ? ' is-next' : ''}`}>
                  <h1 className="editor__doc-title">{it.title}</h1>
                  {it.failed && <p className="combined__failed">{t('combined.unreadable', { reason: it.failed })}</p>}
                  <div className="editor__prose" dangerouslySetInnerHTML={{ __html: it.html }} />
                </section>
              ))}
            </article>
          )}
        </div>
        {/* The map has the marks on it; here they are for the scrollbar. */}
        {find.open && !withMap && (
          <ScrollMarks
            scrollRef={scrollRef}
            count={find.marks.length}
            current={find.current - 1}
            topOf={(n) => find.marks[n]?.getBoundingClientRect().top ?? null}
            places={find.marks}
          />
        )}
        {withMap && items.length > 0 && <TextMap scrollRef={scrollRef} content={items} marks={find.marks} current={find.currentMark} />}
      </div>
      <footer className="editor__status">
        <span>{t('editor.words', { n: total('words') })}</span>
        <span>{t('editor.chars', { n: total('chars') })}</span>
        <button
          type="button"
          className="editor__status-btn editor__status-zoom combined__zoom"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => zoomTo(1)}
          title={t('editor.zoomTitle')}
        >
          {Math.round(zoom * 100)}%
        </button>
      </footer>
    </div>
  )
}
