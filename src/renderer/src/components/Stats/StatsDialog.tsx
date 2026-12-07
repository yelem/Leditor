import { useEffect, useMemo, useState } from 'react'
import type { ProjectStatsReport, WritingDay } from '@shared/stats-types'
import { LANGUAGE_LOCALES } from '@shared/i18n'
import { useProject, useSettings } from '@renderer/store'
import { collectDocuments } from '@renderer/lib/tree'
import { flushAll } from '@renderer/lib/flush-registry'
import { useT } from '@renderer/lib/i18n'
import './stats.css'
import { Icon } from '@renderer/components/common/Icon'
import { useFrameDim } from '@renderer/lib/frame-dim'

/** Days shown in the chart. */
const DAYS = 30
/** Characters in an author's sheet (авторский лист) — the measure used by Russian publishers. */
const CHARS_PER_SHEET = 40_000
/** Silent reading speed, words per minute. */
const READING_WPM = 200

const EMPTY_DAY: WritingDay = { added: 0, removed: 0, minutes: 0 }

function dayKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** The last `count` days, oldest first, with their totals. */
function lastDays(days: Record<string, WritingDay>, count: number): Array<{ key: string; date: Date; day: WritingDay }> {
  const out: Array<{ key: string; date: Date; day: WritingDay }> = []
  const today = new Date()
  for (let i = count - 1; i >= 0; i--) {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i)
    const key = dayKey(date)
    out.push({ key, date, day: days[key] ?? EMPTY_DAY })
  }
  return out
}

/** Consecutive days with writing, ending today (or yesterday, if today is still empty). */
function streak(days: Record<string, WritingDay>): number {
  const today = new Date()
  let offset = (days[dayKey(today)]?.added ?? 0) > 0 ? 0 : 1
  let n = 0
  for (;;) {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset)
    if ((days[dayKey(date)]?.added ?? 0) <= 0) return n
    n++
    offset++
  }
}

/** Project statistics: totals, the daily writing chart, words per chapter. */
export function StatsDialog({ onClose }: { onClose: () => void }): JSX.Element {
  // The OS-drawn window frame cannot be covered by the backdrop: darken it too.
  useFrameDim(true)
  const t = useT()
  const { settings } = useSettings()
  const { projectPath, manifest } = useProject()
  const [report, setReport] = useState<ProjectStatsReport | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const [asTable, setAsTable] = useState(false)
  const locale = LANGUAGE_LOCALES[settings.language]
  const nf = useMemo(() => new Intl.NumberFormat(locale), [locale])
  const df = useMemo(() => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }), [locale])

  useEffect(() => {
    if (!projectPath) return
    let cancelled = false
    // Unsaved edits first: the counts come from the files.
    void flushAll()
      .then(() => window.api.project.statsReport(projectPath))
      .then((r) => {
        if (!cancelled) setReport(r)
      })
      .catch(() => {
        if (!cancelled) setReport({ perDoc: {}, days: {} })
      })
    return () => {
      cancelled = true
    }
  }, [projectPath])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const docs = useMemo(() => collectDocuments(manifest?.tree ?? []), [manifest])
  const perDoc = report?.perDoc ?? {}
  const days = report?.days ?? {}
  const totals = docs.reduce(
    (acc, d) => ({
      words: acc.words + (perDoc[d.id]?.words ?? 0),
      chars: acc.chars + (perDoc[d.id]?.chars ?? 0)
    }),
    { words: 0, chars: 0 }
  )
  const series = lastDays(days, DAYS)
  const today = series[series.length - 1].day
  const active = series.filter((s) => s.day.added > 0)
  const avg = active.length > 0 ? Math.round(active.reduce((a, s) => a + s.day.added, 0) / active.length) : 0
  const minutes = series.reduce((a, s) => a + s.day.minutes, 0)
  const max = Math.max(1, ...series.map((s) => s.day.added))
  const maxDocWords = Math.max(1, ...docs.map((d) => perDoc[d.id]?.words ?? 0))

  const hours = (m: number): string =>
    m >= 60 ? t('stats.hoursMinutes', { h: Math.floor(m / 60), m: m % 60 }) : t('stats.minutes', { m })

  const tile = (label: string, value: string, note?: string): JSX.Element => (
    <div className="stats__tile">
      <div className="stats__tile-label">{label}</div>
      <div className="stats__tile-value">{value}</div>
      {note && <div className="stats__tile-note">{note}</div>}
    </div>
  )

  const hovered = hover !== null ? series[hover] : null

  return (
    <div className="modal__backdrop" onMouseDown={onClose}>
      <div className="stats" role="dialog" aria-label={t('stats.title')} onMouseDown={(e) => e.stopPropagation()}>
        <div className="stats__head">
          <h2 className="stats__title">{t('stats.title')}</h2>
          <button type="button" className="stats__close" onClick={onClose} aria-label={t('common.close')}>
            <Icon name="x" />
          </button>
        </div>

        {!report ? (
          <div className="stats__loading" />
        ) : (
          <div className="stats__body">
            <div className="stats__tiles">
              {tile(
                t('stats.words'),
                nf.format(totals.words),
                t('stats.chapters', { n: docs.length })
              )}
              {tile(
                t('stats.sheets'),
                (totals.chars / CHARS_PER_SHEET).toLocaleString(locale, { maximumFractionDigits: 1 }),
                t('stats.chars', { n: nf.format(totals.chars) })
              )}
              {tile(
                t('stats.today'),
                nf.format(today.added),
                today.removed > 0 ? t('stats.removed', { n: nf.format(today.removed) }) : undefined
              )}
              {tile(t('stats.streak'), nf.format(streak(days)), t('stats.streakNote'))}
              {tile(t('stats.average'), nf.format(avg), t('stats.averageNote', { n: DAYS }))}
              {tile(
                t('stats.time'),
                hours(minutes),
                t('stats.readingTime', { time: hours(Math.round(totals.words / READING_WPM)) })
              )}
            </div>

            <section className="stats__section">
              <div className="stats__section-head">
                <h3 className="stats__subtitle">{t('stats.chartTitle', { n: DAYS })}</h3>
                <button type="button" className="stats__toggle" onClick={() => setAsTable((v) => !v)}>
                  {asTable ? t('stats.showChart') : t('stats.showTable')}
                </button>
              </div>

              {asTable ? (
                <table className="stats__table">
                  <thead>
                    <tr>
                      <th>{t('stats.colDate')}</th>
                      <th>{t('stats.colAdded')}</th>
                      <th>{t('stats.colRemoved')}</th>
                      <th>{t('stats.colTime')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...series].reverse().map((s) => (
                      <tr key={s.key}>
                        <td>{df.format(s.date)}</td>
                        <td>{nf.format(s.day.added)}</td>
                        <td>{nf.format(s.day.removed)}</td>
                        <td>{s.day.minutes > 0 ? hours(s.day.minutes) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="stats__chart">
                  <div className="stats__axis">
                    <span>{nf.format(max === 1 && active.length === 0 ? 0 : max)}</span>
                    <span>0</span>
                  </div>
                  <div className="stats__plot" onMouseLeave={() => setHover(null)}>
                    {series.map((s, i) => (
                      <div
                        key={s.key}
                        className={`stats__col${hover === i ? ' is-hover' : ''}`}
                        tabIndex={0}
                        aria-label={`${df.format(s.date)}: ${t('stats.wordsAdded', { n: nf.format(s.day.added) })}`}
                        onMouseEnter={() => setHover(i)}
                        onFocus={() => setHover(i)}
                        onBlur={() => setHover(null)}
                      >
                        {s.day.added > 0 && (
                          <div className="stats__bar" style={{ height: `${(s.day.added / max) * 100}%` }} />
                        )}
                      </div>
                    ))}
                    {hovered && hover !== null && (
                      <div
                        className="stats__tip"
                        style={{
                          left: `${((hover + 0.5) / DAYS) * 100}%`,
                          transform: `translateX(${hover < 4 ? '-10%' : hover > DAYS - 5 ? '-90%' : '-50%'})`
                        }}
                      >
                        <div className="stats__tip-date">{df.format(hovered.date)}</div>
                        <div>{t('stats.wordsAdded', { n: nf.format(hovered.day.added) })}</div>
                        {hovered.day.removed > 0 && (
                          <div>{t('stats.removed', { n: nf.format(hovered.day.removed) })}</div>
                        )}
                        {hovered.day.minutes > 0 && <div>{hours(hovered.day.minutes)}</div>}
                      </div>
                    )}
                  </div>
                  <div className="stats__xaxis">
                    <span>{df.format(series[0].date)}</span>
                    <span>{df.format(series[Math.floor(DAYS / 2)].date)}</span>
                    <span>{t('stats.todayShort')}</span>
                  </div>
                </div>
              )}
              {Object.keys(days).length === 0 && <p className="stats__note">{t('stats.noHistory')}</p>}
            </section>

            <section className="stats__section">
              <h3 className="stats__subtitle">{t('stats.perChapter')}</h3>
              <table className="stats__table stats__table--docs">
                <tbody>
                  {docs.map((d) => {
                    const w = perDoc[d.id]?.words ?? 0
                    return (
                      <tr key={d.id}>
                        <td className="stats__doc-title">{d.title}</td>
                        <td className="stats__doc-bar">
                          <span style={{ width: `${(w / maxDocWords) * 100}%` }} />
                        </td>
                        <td className="stats__num">{nf.format(w)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </section>
          </div>
        )}
      </div>
    </div>
  )
}
