import { useEffect, useRef } from 'react'
import { useUi } from '@renderer/store'
import { SettingsDialog } from '@renderer/components/Settings'
import { BackupsDialog } from '@renderer/components/Backups/BackupsDialog'
import { RecoverDialog } from '@renderer/components/Backups/RecoverDialog'
import { VersionsDialog } from '@renderer/components/Backups/VersionsDialog'
import { ExportDialog } from '@renderer/components/Export/ExportDialog'
import { ImportDialog } from '@renderer/components/Import/ImportDialog'
import { StatsDialog } from '@renderer/components/Stats/StatsDialog'
import { Palette } from './Palette'
import { ShortcutsDialog } from './ShortcutsDialog'
import { matchesShortcut, useCommands } from './commands'

/**
 * App-wide keyboard shortcuts, the command palette and the app dialogs.
 * Lives in the layout, so all of it also works in focus mode.
 */
export function CommandHost(): JSX.Element {
  const { dialog, closeDialog, palette, versionsOf } = useUi()
  const commands = useCommands()
  const commandsRef = useRef(commands)
  commandsRef.current = commands

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // Already handled — by the editor (its own shortcuts win) or the tree.
      if (e.defaultPrevented) return
      for (const c of commandsRef.current) {
        if (!c.keys || c.keysHandledElsewhere || !matchesShortcut(e, c.keys)) continue
        e.preventDefault()
        if (c.enabled) c.run()
        return
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <>
      {dialog === 'settings' && <SettingsDialog onClose={closeDialog} />}
      {dialog === 'settings-ai' && <SettingsDialog startAt="ai" onClose={closeDialog} />}
      {dialog === 'backups' && <BackupsDialog onClose={closeDialog} />}
      {dialog === 'versions' && versionsOf && <VersionsDialog docId={versionsOf} onClose={closeDialog} />}
      {dialog === 'recover' && <RecoverDialog onClose={closeDialog} />}
      {dialog === 'export' && <ExportDialog onClose={closeDialog} />}
      {dialog === 'import' && <ImportDialog onClose={closeDialog} />}
      {dialog === 'stats' && <StatsDialog onClose={closeDialog} />}
      {dialog === 'shortcuts' && <ShortcutsDialog onClose={closeDialog} />}
      {palette && <Palette key={palette} mode={palette} />}
    </>
  )
}
