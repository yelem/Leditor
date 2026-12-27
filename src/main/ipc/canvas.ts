/**
 * IPC of canvases and story cards.
 */

import { ipcMain } from 'electron'
import { IpcChannels } from '@shared/ipc-contract'
import { collectNodeIds } from '../domain/project-model'
import { assertProject } from '../services/allowed-paths'
import { withLock } from '../services/lock'
import {
  cardsOnCanvases,
  findOnCanvases,
  readCanvas,
  readCards,
  readManifest,
  writeCanvas,
  writeCards
} from '../services/storage'

/** Key of the lock every change of the cards file takes. */
export const cardsLock = (projectPath: string): string => `${projectPath}\u0000cards`
const canvasLock = (projectPath: string, nodeId: string): string =>
  `${projectPath}\u0000canvas\u0000${nodeId}`

export function registerCanvasIpc(): void {
  ipcMain.handle(IpcChannels.canvasLoad, (_e, projectPath: string, nodeId: string) =>
    withLock(canvasLock(assertProject(projectPath), nodeId), () => readCanvas(projectPath, nodeId))
  )
  ipcMain.handle(IpcChannels.canvasSave, (_e, projectPath: string, nodeId: string, items: unknown) =>
    withLock(canvasLock(assertProject(projectPath), nodeId), () =>
      writeCanvas(projectPath, nodeId, items)
    )
  )
  ipcMain.handle(IpcChannels.canvasFind, async (_e, projectPath: string, targetId: string) => {
    const { tree } = await readManifest(assertProject(projectPath))
    return findOnCanvases(projectPath, collectNodeIds(tree, 'canvas'), targetId)
  })
  ipcMain.handle(IpcChannels.cardPlaces, async (_e, projectPath: string) => {
    const { tree } = await readManifest(assertProject(projectPath))
    return cardsOnCanvases(projectPath, collectNodeIds(tree, 'canvas'))
  })
  ipcMain.handle(IpcChannels.cardsLoad, (_e, projectPath: string) =>
    withLock(cardsLock(assertProject(projectPath)), () => readCards(projectPath))
  )
  ipcMain.handle(IpcChannels.cardsSave, (_e, projectPath: string, cards: unknown) =>
    withLock(cardsLock(assertProject(projectPath)), () => writeCards(projectPath, cards))
  )
}
