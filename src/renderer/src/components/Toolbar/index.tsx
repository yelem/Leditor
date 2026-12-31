import { useEffect, useRef, useState } from 'react'
import { useUi, useProject } from '@renderer/store'
import { useT } from '@renderer/lib/i18n'
import { formatShortcut } from '@renderer/components/Palette/commands'
import { Icon } from '@renderer/components/common/Icon'
import './toolbar.css'

/** Sidebar toggle icon: a window with the left or right column marked. */
function PanelIcon({ side }: { side: 'left' | 'right' }): JSX.Element {
  const x = side === 'left' ? 9 : 15
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d={`M${x} 4v16`} />
    </svg>
  )
}

/**
 * The app toolbar, which is also the window title bar: the empty space drags
 * the window, the system window buttons sit over its right end (Windows) or
 * left end (macOS). The centre holds the project name as a command-palette
 * field, like an editor's "command center".
 *
 * On the start screen (`atStart`) only the settings are left of it.
 */
export function Toolbar({ atStart }: { atStart: boolean }): JSX.Element {
  const t = useT()
  const { leftCollapsed, rightCollapsed, toggleLeft, toggleRight, openDialog, openImport, openPalette } = useUi()
  const { manifest, busy, createProject, openProject, closeProject, showCombined, showBoard, projectPath, recent, openProjectByPath } =
    useProject()
  const others = recent.filter((p) => p.path !== projectPath)

  const [menuOpen, setMenuOpen] = useState(false)
  const [recentOpen, setRecentOpen] = useState(false)
  const [menuPos, setMenuPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 })
  const menuBtnRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: MouseEvent): void => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  const openMenu = (): void => {
    if (menuOpen) {
      setMenuOpen(false)
      return
    }
    const rect = menuBtnRef.current?.getBoundingClientRect()
    if (rect) setMenuPos({ left: rect.left, top: rect.bottom + 4 })
    setRecentOpen(false)
    setMenuOpen(true)
  }

  const run = (fn: () => void): void => {
    setMenuOpen(false)
    fn()
  }

  return (
    <>
      <header className="toolbar">
        {!atStart && (
          <>
            <div className="toolbar__group">
              <button
                type="button"
                className="toolbar__icon-toggle"
                onClick={toggleLeft}
                title={leftCollapsed ? t('toolbar.showLeft') : t('toolbar.hideLeft')}
                aria-pressed={!leftCollapsed}
              >
                <PanelIcon side="left" />
              </button>

              <div className="toolbar__dropdown" ref={menuRef}>
              <button
                ref={menuBtnRef}
                type="button"
                className={`toolbar__menu-btn${menuOpen ? ' is-active' : ''}`}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={openMenu}
                disabled={busy}
              >
                {t('toolbar.project')}
                <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                  <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                </svg>
              </button>

              {menuOpen && (
                <ul className="toolbar__menu" role="menu" style={{ left: menuPos.left, top: menuPos.top }}>
                  <li role="menuitem" tabIndex={-1} className="toolbar__menu-item" onClick={() => run(createProject)}>
                    {t('toolbar.create')}
                  </li>
                  <li role="menuitem" tabIndex={-1} className="toolbar__menu-item" onClick={() => run(openProject)}>
                    {t('toolbar.open')}
                  </li>
                  {others.length > 0 && (
                    <li
                      role="menuitem"
                      tabIndex={-1}
                      className="toolbar__menu-item toolbar__menu-item--more"
                      aria-haspopup="menu"
                      onMouseEnter={() => setRecentOpen(true)}
                      onMouseLeave={() => setRecentOpen(false)}
                      onClick={() => setRecentOpen(true)}
                      aria-expanded={recentOpen}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowRight') setRecentOpen(true)
                        else if (e.key === 'ArrowLeft') {
                          e.currentTarget.focus()
                          setRecentOpen(false)
                        }
                      }}
                    >
                      {t('toolbar.recent')}
                      <Icon name="chevronRight" />
                      {recentOpen && (
                        <ul className="toolbar__menu toolbar__submenu" role="menu">
                          {others.map(({ path, title }) => (
                            <li
                              key={path}
                              role="menuitem"
                              tabIndex={-1}
                              className="toolbar__menu-item"
                              title={path}
                              onClick={(e) => {
                                e.stopPropagation()
                                run(() => void openProjectByPath(path))
                              }}
                            >
                              {title}
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  )}
                  <li role="menuitem" tabIndex={-1} className="toolbar__menu-item" onClick={() => run(() => openImport())}>
                    {t('toolbar.import')}
                  </li>
                  {manifest && (
                    <li role="menuitem" tabIndex={-1} className="toolbar__menu-item" onClick={() => run(closeProject)}>
                      {t('toolbar.closeProject')}
                    </li>
                  )}
                  {manifest && (
                    <>
                      <li className="toolbar__menu-sep" role="separator" />
                      <li
                        role="menuitem"
                        tabIndex={-1}
                        className="toolbar__menu-item"
                        onClick={() => run(() => showCombined({ type: 'all' }))}
                      >
                        {t('toolbar.combineAll')}
                      </li>
                      <li
                        role="menuitem"
                        tabIndex={-1}
                        className="toolbar__menu-item"
                        onClick={() => run(() => showBoard({ type: 'all' }))}
                      >
                        {t('toolbar.board')}
                      </li>
                      <li role="menuitem" tabIndex={-1} className="toolbar__menu-item" onClick={() => run(() => openDialog('stats'))}>
                        {t('toolbar.stats')}
                      </li>
                      <li className="toolbar__menu-sep" role="separator" />
                      <li role="menuitem" tabIndex={-1} className="toolbar__menu-item" onClick={() => run(() => openDialog('export'))}>
                        {t('toolbar.export')}
                      </li>
                      <li role="menuitem" tabIndex={-1} className="toolbar__menu-item" onClick={() => run(() => openDialog('backups'))}>
                        {t('toolbar.backups')}
                      </li>
                    </>
                  )}
                </ul>
              )}
              </div>
            </div>

            <button
              type="button"
              className="toolbar__center"
              title={t('toolbar.commandsTitle')}
              onClick={() => openPalette('commands')}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <span className={`toolbar__project-name${manifest ? '' : ' is-empty'}`}>
                {manifest?.title ?? t('toolbar.noProject')}
              </span>
              <kbd className="toolbar__kbd">{formatShortcut({ code: 'KeyP' })}</kbd>
            </button>
          </>
        )}

        <div className="toolbar__group toolbar__group--right">
          <button
            type="button"
            className="toolbar__icon-toggle"
            title={t('toolbar.settings')}
            onClick={() => openDialog('settings')}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
          {!atStart && (
            <button
              type="button"
              className="toolbar__icon-toggle"
              onClick={toggleRight}
              title={rightCollapsed ? t('toolbar.showRight') : t('toolbar.hideRight')}
              aria-pressed={!rightCollapsed}
            >
              <PanelIcon side="right" />
            </button>
          )}
        </div>
      </header>
    </>
  )
}
