/**
 * Project workspace data IPC: chat history and the chapter-summaries cache.
 */

import { ipcMain } from 'electron'
import { IpcChannels } from '@shared/ipc-contract'
import type { AiChatMessage } from '@shared/ai-types'
import type { ProjectChatContext } from '@shared/context-selection'
import {
  readChat,
  readChatContext,
  readNote,
  readSummaries,
  writeChat,
  writeChatContext,
  writeNote,
  writeSummaries
} from '../services/storage'
import { assertProject } from '../services/allowed-paths'

export function registerWorkspaceIpc(): void {
  ipcMain.handle(IpcChannels.chatLoad, (_e, projectPath: string, workId: string) =>
    readChat(assertProject(projectPath), workId)
  )
  ipcMain.handle(
    IpcChannels.chatSave,
    (_e, projectPath: string, workId: string, messages: AiChatMessage[]) =>
      writeChat(assertProject(projectPath), workId, messages)
  )
  ipcMain.handle(IpcChannels.summariesLoad, (_e, projectPath: string) =>
    readSummaries(assertProject(projectPath))
  )
  ipcMain.handle(
    IpcChannels.summariesSave,
    (_e, projectPath: string, summaries: Record<string, string>) =>
      writeSummaries(assertProject(projectPath), summaries)
  )
  ipcMain.handle(IpcChannels.chatContextLoad, (_e, projectPath: string) =>
    readChatContext(assertProject(projectPath))
  )
  ipcMain.handle(
    IpcChannels.chatContextSave,
    (_e, projectPath: string, context: ProjectChatContext) =>
      writeChatContext(assertProject(projectPath), context)
  )
  ipcMain.handle(IpcChannels.noteLoad, (_e, projectPath: string, nodeId: string) =>
    readNote(assertProject(projectPath), nodeId)
  )
  ipcMain.handle(IpcChannels.noteSave, (_e, projectPath: string, nodeId: string, text: string) =>
    writeNote(assertProject(projectPath), nodeId, text)
  )
}
