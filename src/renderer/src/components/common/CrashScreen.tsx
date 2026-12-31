import { Component, type ReactNode } from 'react'
import { flushAll } from '@renderer/lib/flush-registry'
import { tGlobal } from '@renderer/lib/i18n'
import { LAST_PROJECT_KEY } from '@renderer/store/project'
import './crash.css'

interface State {
  error: unknown
}

/**
 * Stands in for the window when it cannot be drawn: an empty one would come
 * back at every start, with no way out of the project that causes it.
 */
export class CrashScreen extends Component<{ children: ReactNode }, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: unknown): State {
    return { error: error ?? new Error('?') }
  }

  private again = async (close: boolean): Promise<void> => {
    // What was being written goes on: the texts are kept outside the window.
    await flushAll()
    if (close) localStorage.removeItem(LAST_PROJECT_KEY)
    window.location.reload()
  }

  render(): ReactNode {
    const { error } = this.state
    if (error === null) return this.props.children
    return (
      <main className="crash">
        <h1 className="crash__title">{tGlobal('crash.title')}</h1>
        <p className="crash__reason">{error instanceof Error ? error.message : String(error)}</p>
        <div className="crash__actions">
          <button type="button" className="btn btn--primary" onClick={() => void this.again(false)}>
            {tGlobal('crash.reload')}
          </button>
          <button type="button" className="btn" onClick={() => void this.again(true)}>
            {tGlobal('crash.close')}
          </button>
        </div>
      </main>
    )
  }
}
