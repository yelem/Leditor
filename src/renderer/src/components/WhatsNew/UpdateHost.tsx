import { useCallback, useEffect, useState } from 'react'
import { notesBetween, type VersionNotes } from '@shared/whats-new'
import { usedBefore } from '@renderer/lib/used-before'
import type { UpdateStatus } from '@shared/update-types'
import { OWN_NOTES, WhatsNewDialog, type UpdateOffer } from './WhatsNewDialog'

/** The version whose notes were shown last. */
const SEEN_KEY = 'book-editor.seenVersion'

/** What an update brings: when it is ready to install, and once it is installed. */
export function UpdateHost(): JSX.Element | null {
  const [offer, setOffer] = useState<UpdateOffer | null>(null)
  const [installed, setInstalled] = useState<VersionNotes[]>([])

  useEffect(() => {
    const onStatus = (s: UpdateStatus): void => {
      if (s.state === 'found' || s.state === 'downloaded') setOffer({ version: s.version, notes: s.notes, status: s })
      // How the download goes is told where it was started, while that is open.
      else if (s.state === 'downloading' || (s.state === 'error' && s.page)) setOffer((o) => o && { ...o, status: s })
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

  const closeOffer = useCallback(() => setOffer(null), [])
  const closeInstalled = useCallback(() => setInstalled([]), [])

  if (offer) return <WhatsNewDialog notes={offer.notes} offer={offer} onClose={closeOffer} />
  if (installed.length > 0) return <WhatsNewDialog notes={installed} onClose={closeInstalled} />
  return null
}
