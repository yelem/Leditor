import { useMemo } from 'react'
import type { NodeType } from '@shared/project-types'
import { useProject, useSettings, useUi } from '@renderer/store'
import { collectDocuments, indexTree } from '@renderer/lib/tree'
import { useT, type TranslationKey } from '@renderer/lib/i18n'
import { insertSceneBreak, pickPicturesForChapter } from '@renderer/components/Editor/image'
import { useBookCanvas } from '@renderer/components/Canvas/book-canvas'
import { openCardsDialog } from '@renderer/components/Cards/cards-ui'
import { workOf } from '@shared/card-types'

/** A keyboard shortcut: always with Ctrl (⌘ on macOS), matched by physical key. */
export interface Shortcut {
  /** KeyboardEvent.code — independent of the keyboard layout. */
  code: string
  shift?: boolean
  alt?: boolean
}

export interface Command {
  id: string
  title: string
  group: 'navigate' | 'chapter' | 'view' | 'project' | 'app'
  keys?: Shortcut
  /**
   * The shortcut is handled where it applies (e.g. Ctrl+F by the editor); the
   * global handler leaves it alone and it is only listed.
   */
  keysHandledElsewhere?: boolean
  enabled: boolean
  run: () => void
}

export const IS_MAC = navigator.platform.toLowerCase().includes('mac')

const KEY_LABELS: Record<string, string> = {
  Comma: ',',
  Period: '.',
  Slash: '/',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  Enter: 'Enter',
  Equal: '+',
  Minus: '−'
}

/** Human-readable shortcut, e.g. "Ctrl+Shift+F" or "⌘⇧F". */
export function formatShortcut(s: Shortcut): string {
  const key = KEY_LABELS[s.code] ?? s.code.replace(/^Key|^Digit/, '')
  if (IS_MAC) return `⌘${s.alt ? '⌥' : ''}${s.shift ? '⇧' : ''}${key}`
  const ctrl = document.documentElement.lang === 'de' ? 'Strg' : 'Ctrl'
  return [ctrl, s.alt ? 'Alt' : '', s.shift ? 'Shift' : '', key].filter(Boolean).join('+')
}

/** Whether a key event is this shortcut. */
export function matchesShortcut(e: KeyboardEvent, s: Shortcut): boolean {
  const primary = IS_MAC ? e.metaKey : e.ctrlKey
  return (
    primary &&
    e.code === s.code &&
    e.shiftKey === Boolean(s.shift) &&
    e.altKey === Boolean(s.alt)
  )
}

/**
 * Every app command, with its current availability.
 *
 * Shortcuts avoid the editor's own (tiptap: Ctrl+, Ctrl+. and Ctrl+Shift+
 * 7/8/9/B/E/H/J/L/R/S/Z): inside the editor those win, since ProseMirror
 * handles the key first and the global handler skips handled events.
 */
export function useCommands(): Command[] {
  const t = useT()
  const ui = useUi()
  const project = useProject()
  const { toggleTheme, settings } = useSettings()
  const assistant = settings.ai.enabled
  const bookCanvas = useBookCanvas()
  const { manifest, activeDocId, combinedScope, boardScope, canvasId, layout } = project
  // The center shows a chapter in the editor, not one of the other views.
  const inEditor = activeDocId !== null && !combinedScope && !boardScope && !canvasId
  const hasProject = manifest !== null

  return useMemo(() => {
    const tree = manifest?.tree ?? []
    const docs = collectDocuments(tree)
    const pos = activeDocId ? docs.findIndex((d) => d.id === activeDocId) : -1

    const goRelative = (step: number): void => {
      if (docs.length === 0) return
      const next = pos === -1 ? (step > 0 ? 0 : docs.length - 1) : pos + step
      if (next >= 0 && next < docs.length) project.selectDocument(docs[next].id)
    }

    // New node next to the open chapter (or at the end of the project).
    const createNear = (type: NodeType): void => {
      const idx = indexTree(tree)
      const open = canvasId ?? activeDocId
      if (open && idx.nodeOf.has(open)) {
        void project.createTreeNode(
          idx.parentOf.get(open) ?? null,
          type,
          (idx.indexOf.get(open) ?? 0) + 1
        )
      } else {
        void project.createTreeNode(null, type)
      }
    }

    const cmd = (
      id: string,
      key: TranslationKey,
      group: Command['group'],
      run: () => void,
      opts: { keys?: Shortcut; enabled?: boolean; elsewhere?: boolean } = {}
    ): Command => ({
      id,
      title: t(key),
      group,
      run,
      keys: opts.keys,
      keysHandledElsewhere: opts.elsewhere,
      enabled: opts.enabled ?? true
    })

    const all = [
      cmd('palette.commands', 'cmd.palette', 'navigate', () => ui.openPalette('commands'), {
        keys: { code: 'KeyP' }
      }),
      cmd('palette.files', 'cmd.gotoChapter', 'navigate', () => ui.openPalette('files'), {
        keys: { code: 'KeyO' },
        enabled: hasProject
      }),
      cmd('search.project', 'cmd.searchProject', 'navigate', ui.showSearch, {
        keys: { code: 'KeyF', shift: true },
        enabled: hasProject
      }),
      cmd(
        'search.chapter',
        'cmd.findInChapter',
        'navigate',
        () => {
          if (activeDocId) ui.setPendingFind({ docId: activeDocId, query: '', caseSensitive: false, index: 0 })
        },
        { keys: { code: 'KeyF' }, elsewhere: true, enabled: inEditor }
      ),
      cmd(
        'replace.chapter',
        'cmd.replaceInChapter',
        'navigate',
        () => {
          if (activeDocId) ui.setPendingFind({ docId: activeDocId, query: '', caseSensitive: false, index: 0, replace: true })
        },
        { keys: IS_MAC ? { code: 'KeyF', alt: true } : { code: 'KeyH' }, elsewhere: true, enabled: inEditor }
      ),
      cmd('chapter.next', 'cmd.nextChapter', 'navigate', () => goRelative(1), {
        keys: { code: 'PageDown' },
        enabled: docs.length > 0
      }),
      cmd('chapter.prev', 'cmd.prevChapter', 'navigate', () => goRelative(-1), {
        keys: { code: 'PageUp' },
        enabled: docs.length > 0
      }),

      // Skipped with one chapter open: on macOS the keys close the window then.
      cmd('chapter.close', 'cmd.closePane', 'navigate', () => project.closeEditorPane(layout.activeId), {
        keys: { code: 'KeyW' },
        enabled: inEditor && layout.panes.length > 1,
        elsewhere: layout.panes.length < 2
      }),

      cmd('node.newDoc', 'cmd.newChapter', 'chapter', () => createNear('document'), {
        keys: { code: 'KeyN' },
        enabled: hasProject
      }),
      cmd('node.newFolder', 'cmd.newFolder', 'chapter', () => createNear('folder'), {
        keys: { code: 'KeyN', shift: true },
        enabled: hasProject
      }),
      cmd('node.newCanvas', 'cmd.newCanvas', 'chapter', () => void bookCanvas.add(), { enabled: hasProject }),
      cmd(
        'card.new',
        'cmd.newCard',
        'chapter',
        () => openCardsDialog({ type: 'new', kind: 'character', workId: workOf(tree, canvasId ?? activeDocId) }),
        { enabled: hasProject }
      ),
      cmd('card.collect', 'cmd.collectCards', 'chapter', () => openCardsDialog({ type: 'collect', task: 'cards', canvasId }), {
        enabled: hasProject
      }),
      cmd(
        'card.contradictions',
        'cmd.contradictions',
        'chapter',
        () => openCardsDialog({ type: 'collect', task: 'contradictions', canvasId }),
        { enabled: hasProject }
      ),
      cmd('card.kinds', 'cmd.cardKinds', 'chapter', () => openCardsDialog({ type: 'kinds' }), { enabled: hasProject }),
      cmd('chapter.sceneBreak', 'cmd.sceneBreak', 'chapter', insertSceneBreak, { enabled: inEditor }),
      cmd('chapter.insertImage', 'cmd.insertImage', 'chapter', () => void pickPicturesForChapter(), {
        enabled: inEditor
      }),

      cmd('view.left', 'cmd.toggleLeft', 'view', ui.toggleLeft, { keys: { code: 'Digit1', shift: true } }),
      cmd('view.right', 'cmd.toggleRight', 'view', ui.toggleRight, { keys: { code: 'Digit2', shift: true } }),
      cmd('view.focus', 'cmd.focusMode', 'view', ui.toggleFocus, {
        keys: { code: 'KeyD', shift: true },
        enabled: hasProject
      }),
      cmd(
        'view.typewriter',
        'cmd.typewriter',
        'view',
        () => {
          if (manifest) void project.updateSettings({ typewriterMode: !manifest.settings.typewriterMode })
        },
        { enabled: hasProject }
      ),
      cmd(
        'view.pageBreaks',
        'cmd.pageBreaks',
        'view',
        () => {
          if (manifest) void project.updateSettings({ pageBreaks: !manifest.settings.pageBreaks })
        },
        { enabled: hasProject }
      ),
      cmd('view.canvas', 'cmd.canvas', 'view', canvasId ? bookCanvas.hide : bookCanvas.show, {
        keys: { code: 'KeyM', shift: true },
        enabled: hasProject
      }),
      cmd('view.theme', 'cmd.toggleTheme', 'view', toggleTheme),
      cmd('view.board', 'cmd.board', 'view', () => project.showBoard({ type: 'all' }), {
        keys: { code: 'KeyK', shift: true },
        enabled: hasProject
      }),
      cmd('view.combined', 'cmd.combined', 'view', () => project.showCombined({ type: 'all' }), {
        enabled: hasProject
      }),

      cmd('project.stats', 'cmd.stats', 'project', () => ui.openDialog('stats'), { enabled: hasProject }),
      cmd('project.export', 'cmd.export', 'project', () => ui.openDialog('export'), {
        enabled: hasProject
      }),
      cmd('project.import', 'cmd.import', 'project', () => ui.openImport()),
      cmd('project.backups', 'cmd.backups', 'project', () => ui.openDialog('backups'), {
        enabled: hasProject
      }),
      cmd('project.versions', 'versions.title', 'project', () => activeDocId && ui.openVersions(activeDocId), {
        enabled: activeDocId !== null
      }),
      cmd('project.recover', 'recover.title', 'project', () => ui.openDialog('recover')),
      cmd('project.new', 'cmd.newProject', 'project', () => void project.createProject()),
      cmd('project.open', 'cmd.openProject', 'project', () => void project.openProject(), {
        keys: { code: 'KeyO', shift: true }
      }),
      cmd('project.close', 'cmd.closeProject', 'project', project.closeProject, { enabled: hasProject }),

      // No Ctrl+, — the editor uses it for subscript.
      cmd('app.settings', 'cmd.settings', 'app', () => ui.openDialog('settings')),
      cmd('app.shortcuts', 'cmd.shortcuts', 'app', () => ui.openDialog('shortcuts'), {
        keys: { code: 'Slash' }
      })
    ]
    return assistant ? all : all.filter((c) => c.id !== 'card.collect' && c.id !== 'card.contradictions')
  }, [assistant, t, ui, project, toggleTheme, manifest, activeDocId, canvasId, layout, bookCanvas, inEditor, hasProject])
}
