/**
 * Project export IPC (Word/FB2/EPUB).
 */

import { ipcMain } from 'electron'
import { IpcChannels } from '@shared/ipc-contract'
import type { ExportFormat, ExportOptions, ExportResult } from '@shared/export-types'
import { exportProject } from '../services/export'
import { assertDirectory, assertProject } from '../services/allowed-paths'
import { recallExportLocation, rememberExportLocation } from '../services/export-location'

const FORMATS: ExportFormat[] = ['docx', 'epub', 'fb2']

export function registerExportIpc(): void {
  ipcMain.handle(
    IpcChannels.exportRun,
    async (event, projectPath: string, options: ExportOptions): Promise<ExportResult> => {
      // The output folder only ever comes from dialog:pickDirectory (or
      // export:lastDir, which re-admits a folder an earlier export used), so
      // it has to be one main itself handed out.
      const project = assertProject(projectPath)
      // It becomes the extension of the file.
      if (!FORMATS.includes(options.format)) throw new Error('Unknown export format')
      const outputDir = assertDirectory(options.outputDir)
      const result = await exportProject(project, { ...options, outputDir }, (done, total) =>
        event.sender.send(IpcChannels.exportProgress, { done, total })
      )
      // Failing to remember the folder must not turn a finished export into an error.
      if (result.existing.length === 0) {
        await rememberExportLocation(project, outputDir, workKey(options.workId)).catch(() => undefined)
      }
      return result
    }
  )

  ipcMain.handle(
    IpcChannels.exportLastDir,
    (_event, projectPath: string, workId: unknown): Promise<string | null> =>
      recallExportLocation(assertProject(projectPath), workKey(workId))
  )
}

/** A work id from the renderer, used only as a lookup key (tree ids are short). */
function workKey(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= 200 ? value : null
}
