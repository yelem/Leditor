import React from 'react'
import ReactDOM from 'react-dom/client'
import { ProjectProvider, SettingsProvider, UiProvider } from '@renderer/store'
import { flushToLeave } from '@renderer/lib/flush-registry'
import { installFocusTrap } from '@renderer/lib/focus-trap'
import { installImeGuard } from '@renderer/lib/ime'
import { installSelectEscape } from '@renderer/lib/select-escape'
import App from './App'
import { CrashScreen } from './components/common/CrashScreen'
import './styles/index.css'

// The window is closing: immediately write pending autosaves (chapter text,
// notes) and confirm to main that closing may proceed.
window.api.app.onWillClose(() => {
  void flushToLeave().then(
    (saved) => window.api.app.closeReady(saved),
    () => window.api.app.closeReady(false)
  )
})

installImeGuard()
installSelectEscape()
installFocusTrap()

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <CrashScreen>
      <SettingsProvider>
        <UiProvider>
          <ProjectProvider>
            <App />
          </ProjectProvider>
        </UiProvider>
      </SettingsProvider>
    </CrashScreen>
  </React.StrictMode>
)
