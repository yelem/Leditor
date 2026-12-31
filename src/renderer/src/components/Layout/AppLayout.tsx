import { useEffect } from 'react'
import { useUi, useProject, useSettings } from '@renderer/store'
import { Toolbar } from '@renderer/components/Toolbar'
import { Editor } from '@renderer/components/Editor'
import { CombinedView } from '@renderer/components/Combined/CombinedView'
import { Board } from '@renderer/components/Board/Board'
import { Canvas } from '@renderer/components/Canvas/Canvas'
import { CardsHost } from '@renderer/components/Cards/CardsHost'
import { CommandHost } from '@renderer/components/Palette/CommandHost'
import { DockColumn, DockEdge } from '@renderer/components/Dock/Dock'
import { UpdateHost } from '@renderer/components/WhatsNew/UpdateHost'
import { StartScreen } from '@renderer/components/Start/StartScreen'
import { WelcomeHost } from '@renderer/components/Welcome/WelcomeHost'
import { Resizer } from './Resizer'
import { useT } from '@renderer/lib/i18n'
import { canImport } from '@renderer/lib/import'
import { flushAll } from '@renderer/lib/flush-registry'
import './layout.css'
import { Icon } from '@renderer/components/common/Icon'

/** Application shell: toolbar on top + three working panels. */
export function AppLayout(): JSX.Element {
  const t = useT()
  const {
    leftWidth,
    rightWidth,
    leftCollapsed,
    rightCollapsed,
    focusMode,
    resizeLeft,
    resizeRight,
    setFocus,
    openImport,
    dock
  } = useUi()
  const {
    error,
    notice,
    clearNotice,
    clearError,
    reportBackupError,
    projectPath,
    restoring,
    combinedScope,
    boardScope,
    canvasId,
    openProjectByPath
  } = useProject()
  const { settings } = useSettings()
  const backupInterval = settings.backup.intervalMinutes

  // Exit focus mode with Escape.
  useEffect(() => {
    if (!focusMode) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setFocus(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focusMode, setFocus])

  // While a mouse button is held, the title bar is not a window-drag area
  // (toolbar.css): otherwise a text selection dragged up over it stops, as the
  // system takes the mouse there.
  useEffect(() => {
    const body = document.body
    const down = (e: PointerEvent): void => {
      if (e.button === 0) body.classList.add('is-pointer-down')
    }
    const up = (): void => body.classList.remove('is-pointer-down')
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    window.addEventListener('blur', up)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
      window.removeEventListener('blur', up)
      up()
    }
  }, [])

  // Dragging a *.bookproj folder onto the window opens the project, book files are imported.
  useEffect(() => {
    const onDragOver = (e: DragEvent): void => {
      if (e.dataTransfer?.types?.includes('Files')) e.preventDefault()
    }
    const onDrop = (e: DragEvent): void => {
      const file = e.dataTransfer?.files?.[0]
      if (!file) return
      const path = window.api.app.pathForFile(file)
      if (path && path.toLowerCase().endsWith('.bookproj')) {
        e.preventDefault()
        void openProjectByPath(path)
        return
      }
      // Book files: the import dialog opens with them.
      const books = Array.from(e.dataTransfer?.files ?? []).filter((f) => canImport(f.name))
      if (books.length > 0 && !e.defaultPrevented) {
        e.preventDefault()
        openImport(books)
      }
    }
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('drop', onDrop)
    }
  }, [openProjectByPath, openImport])

  // Interval auto-snapshot while a project is open. A failure is shown in the
  // error banner: silently skipped snapshots leave the project unprotected
  // without any sign of it.
  useEffect(() => {
    if (!projectPath || backupInterval <= 0) return
    const id = setInterval(
      () => {
        // Pending edits first: the snapshot copies what is on disk.
        void flushAll()
          .then(() => window.api.backup.snapshot(projectPath, 'interval'))
          .catch(reportBackupError)
      },
      backupInterval * 60 * 1000
    )
    return () => clearInterval(id)
  }, [projectPath, backupInterval, reportBackupError])

  const atStart = !projectPath && !restoring
  const focused = focusMode && !atStart
  // A side with no panels docked takes no room at all.
  const showLeft = !focusMode && !leftCollapsed && dock.left.length > 0
  const showRight = !focusMode && !rightCollapsed && dock.right.length > 0

  return (
    <div className={`app${focused ? ' app--focus' : ''}`}>
      {/* In focus mode a bare strip stays: it drags the window and keeps the
          system window buttons off the text. */}
      {focused ? <div className="titlebar-strip" /> : <Toolbar atStart={atStart} />}
      <CommandHost />
      <CardsHost />
      <UpdateHost />
      <WelcomeHost />

      {error && (
        <div className="app__error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={clearError} aria-label={t('common.close')}>
            <Icon name="x" />
          </button>
        </div>
      )}

      {notice && (
        <div className="app__error app__error--notice" role="status">
          <span>{notice}</span>
          <button type="button" onClick={clearNotice} aria-label={t('common.close')}>
            <Icon name="x" />
          </button>
        </div>
      )}

      {atStart ? (
        <StartScreen />
      ) : (
        <div className="workspace">
          {showLeft ? (
            <>
              <aside className="panel panel--left" style={{ width: leftWidth }}>
                <DockColumn side="left" />
              </aside>
              <Resizer onResize={resizeLeft} ariaLabel={t('app.resizeLeft')} />
            </>
          ) : (
            !focusMode && <DockEdge side="left" />
          )}

          <main className="panel panel--center">
            {canvasId ? <Canvas /> : boardScope ? <Board /> : combinedScope ? <CombinedView /> : <Editor />}
          </main>

          {showRight ? (
            <>
              <Resizer onResize={resizeRight} ariaLabel={t('app.resizeRight')} />
              <aside className="panel panel--right" style={{ width: rightWidth }}>
                <DockColumn side="right" />
              </aside>
            </>
          ) : (
            !focusMode && <DockEdge side="right" />
          )}
        </div>
      )}
    </div>
  )
}
