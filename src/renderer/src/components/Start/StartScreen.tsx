import { useEffect, useMemo, useState } from 'react'
import { useProject, useSettings, useUi } from '@renderer/store'
import { useT } from '@renderer/lib/i18n'
import { splitPath } from '@renderer/lib/recent-projects'
import { Icon } from '@renderer/components/common/Icon'
import { LANGUAGE_LOCALES } from '@shared/i18n'
import './start.css'

const DAY_MS = 86_400_000

/** "today", "3 days ago", then the date. */
function useWhen(): (time: number) => string {
  const { settings } = useSettings()
  const locale = LANGUAGE_LOCALES[settings.language]
  return useMemo(() => {
    const near = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
    const date = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' })
    const midnight = (time: number): number => new Date(time).setHours(0, 0, 0, 0)
    return (time) => {
      // Rounded: a day is an hour shorter or longer when the clocks change.
      const days = Math.round((midnight(Date.now()) - midnight(time)) / DAY_MS)
      return days >= 0 && days < 7 ? near.format(-days, 'day') : date.format(time)
    }
  }, [locale])
}

/** The window without a project: make one, open one, or go back to a recent one. */
export function StartScreen(): JSX.Element {
  const t = useT()
  const when = useWhen()
  const { openDialog, openImport } = useUi()
  const { busy, recent, createProject, openProject, openProjectByPath, forgetProject } = useProject()

  /** Paths where there is no project now: the disk may be unplugged. */
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    let stale = false
    const check = (): void => {
      const paths = recent.map((p) => p.path)
      if (paths.length === 0) return
      void window.api.project.reachable(paths).then((found) => {
        if (!stale) setMissing(new Set(paths.filter((_, i) => found[i] === 'gone' || found[i] === 'away')))
      })
    }
    check()
    window.addEventListener('focus', check)
    return () => {
      stale = true
      window.removeEventListener('focus', check)
    }
  }, [recent])

  return (
    <main className="start">
      <div className="start__body">
        <h1 className="start__name">Leditor</h1>
        <div className="start__actions">
          <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void createProject()}>
            {t('toolbar.create')}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => void openProject()}>
            {t('toolbar.open')}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => openImport()}>
            {t('toolbar.import')}
          </button>
          <button type="button" className="start__recover" onClick={() => openDialog('recover')}>
            {t('recover.button')}
          </button>
        </div>

        {recent.length > 0 ? (
          <section className="start__recent" aria-labelledby="start-recent">
            <h2 id="start-recent" className="start__heading">
              {t('start.recent')}
            </h2>
            <ul className="start__list">
              {recent.map(({ path, title, openedAt }) => {
                const gone = missing.has(path)
                return (
                  <li key={path} className={`start__item${gone ? ' is-missing' : ''}`}>
                    <button
                      type="button"
                      className="start__open"
                      title={path}
                      disabled={busy}
                      onClick={() => void openProjectByPath(path)}
                    >
                      <span className="start__book">
                        <span className="start__title">{title}</span>
                        <span className="start__folder">{splitPath(path).folder}</span>
                      </span>
                      <span className="start__when">
                        {gone ? t('start.missing') : openedAt > 0 ? when(openedAt) : ''}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="start__forget"
                      title={t('start.forget')}
                      aria-label={`${t('start.forget')}: ${title}`}
                      onClick={() => forgetProject(path)}
                    >
                      <Icon name="x" />
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        ) : (
          <p className="start__hint">{t('editor.emptyProject')}</p>
        )}
      </div>
    </main>
  )
}
