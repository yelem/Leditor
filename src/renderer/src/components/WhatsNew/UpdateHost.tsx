import { useCallback, useEffect, useState } from 'react'
import { notesBetween, type VersionNotes } from '@shared/whats-new'
import type { UpdateStatus } from '@shared/update-types'
import { OWN_NOTES, WhatsNewDialog } from './WhatsNewDialog'

/** The version whose notes were shown last. */
const SEEN_KEY = 'book-editor.seenVersion'

// Read before anything is stored: a first start has nothing to compare with.
const usedBefore = localStorage.length > 0

/** What an update brings: when it is ready to install, and once it is installed. */
export function UpdateHost(): JSX.Element | null {
  const [ready, setReady] = useState<{ version: string; notes: VersionNotes[] } | null>(null)
  const [installed, setInstalled] = useState<VersionNotes[]>([])

  useEffect(() => {
    const onStatus = (s: UpdateStatus): void => {
      if (s.state === 'downloaded') setReady({ version: s.version, notes: s.notes })
    }
    window.api.update.current().then(onStatus).catch(() => undefined)
    return window.api.update.onStatus(onStatus)
  }, [])

  useEffect(() => {
    window.api.update
      .appVersion()
      .then((version) => {
        const seen = localStorage.getItem(SEEN_KEY)
        if (seen === version) return
        localStorage.setItem(SEEN_KEY, version)
        // Versions before this one kept no record: only the newest is told.
        if (seen) setInstalled(notesBetween(OWN_NOTES, seen, version))
        else if (usedBefore) setInstalled(OWN_NOTES.filter((n) => n.version === version))
      })
      .catch(() => undefined)
  }, [])

  const closeReady = useCallback(() => setReady(null), [])
  const closeInstalled = useCallback(() => setInstalled([]), [])

  if (ready) return <WhatsNewDialog notes={ready.notes} ready={ready.version} onClose={closeReady} />
  if (installed.length > 0) return <WhatsNewDialog notes={installed} onClose={closeInstalled} />
  return null
}
