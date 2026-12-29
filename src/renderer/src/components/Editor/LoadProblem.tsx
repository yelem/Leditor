import { useT } from '@renderer/lib/i18n'

interface LoadProblemProps {
  kind: 'missing' | 'unreadable'
  onRetry: () => void
  onBackups: () => void
  onStartEmpty: () => void
}

/** Shown in place of the text of a chapter that could not be read. */
export function LoadProblem({ kind, onRetry, onBackups, onStartEmpty }: LoadProblemProps): JSX.Element {
  const t = useT()
  return (
    <div className="editor__problem" role="alert">
      <h2>{t('editor.problemTitle')}</h2>
      <p>{t(kind === 'missing' ? 'editor.problemMissing' : 'editor.problemUnreadable')}</p>
      <div className="editor__problem-actions">
        <button type="button" className="btn btn--primary" onClick={onBackups}>
          {t('versions.menu')}
        </button>
        <button type="button" className="btn" onClick={onRetry}>
          {t('editor.problemRetry')}
        </button>
        {kind === 'missing' && (
          <button type="button" className="btn" onClick={onStartEmpty}>
            {t('editor.problemEmpty')}
          </button>
        )}
      </div>
    </div>
  )
}
