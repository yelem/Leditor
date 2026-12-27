/**
 * Global settings IPC handlers (settings:get/set).
 */

import { ipcMain } from 'electron'
import { abortAiRequests } from './ai'
import { setSpellLanguages } from '../services/spell-languages'
import { IpcChannels } from '@shared/ipc-contract'
import type { GlobalSettings } from '@shared/settings-types'
import { getSettings, saveSettings, withSettingsLock } from '../services/settings'
import { forgetKeysOfChangedProfiles } from '../services/ai-keys'
import { chatGptSessions } from '../services/chatgpt/instance'

export function registerSettingsIpc(): void {
  ipcMain.handle(IpcChannels.settingsGet, () => getSettings())

  ipcMain.handle(IpcChannels.settingsSet, (event, incoming: GlobalSettings) =>
    withSettingsLock(async () => {
      const current = await getSettings()
      const requested = incoming && typeof incoming === 'object' ? incoming : current
      const saved = await saveSettings({
        ...requested,
        // The snapshots folder is main's to set (backup:pickLocation): main
        // writes and deletes there, so it must come from the user's own pick.
        backup: { ...requested.backup, customLocation: current.backup.customLocation }
      })
      await forgetKeysOfChangedProfiles(current.ai, saved.ai)
      // A ChatGPT profile that was deleted or turned into another kind loses
      // its sign-in (revoked at OpenAI when possible). Other profiles and
      // sessions of profiles still being edited are untouched.
      for (const old of current.ai.profiles) {
        if (old.kind !== 'chatgpt-plan') continue
        const next = saved.ai.profiles.find((p) => p.id === old.id)
        if (!next || next.kind !== 'chatgpt-plan') {
          void chatGptSessions().signOut(old.id, true).catch(() => undefined)
        }
      }
      if (!saved.ai.enabled) abortAiRequests()
      setSpellLanguages(event.sender.session, saved.language)
      return saved
    })
  )
}
