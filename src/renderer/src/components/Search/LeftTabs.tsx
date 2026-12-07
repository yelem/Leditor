import { useUi } from '@renderer/store'
import './search.css'
import { useT } from '@renderer/lib/i18n'

/** Tabs of the left panel: the project tree and the project-wide search. */
export function LeftTabs(): JSX.Element {
  const t = useT()
  const { leftTab, setLeftTab, showSearch } = useUi()
  return (
    <div className="ltabs" role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={leftTab === 'project'}
        className={`ltabs__tab${leftTab === 'project' ? ' is-active' : ''}`}
        onClick={() => setLeftTab('project')}
      >
        {t('tree.panelTitle')}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={leftTab === 'search'}
        className={`ltabs__tab${leftTab === 'search' ? ' is-active' : ''}`}
        onClick={showSearch}
      >
        {t('search.tab')}
      </button>
    </div>
  )
}
