import type { IpcMainInvokeEvent } from 'electron'
import { IpcChannels } from '@shared/ipc-contract'
import { writeOver } from '../services/outside-changes'
import { lockedSnapshot } from './backup'

/**
 * Write a file of the open project. When another program has changed it, the
 * project is copied to the backups first and the renderer is told; `nodeId` is
 * the chapter or canvas, null for the cards.
 */
export async function saveOver(
  event: IpcMainInvokeEvent,
  projectPath: string,
  file: string,
  nodeId: string | null,
  write: () => Promise<void>
): Promise<void> {
  const other = await writeOver(file, () => lockedSnapshot(projectPath, 'outside'), write)
  if (other && !event.sender.isDestroyed()) event.sender.send(IpcChannels.appChangedOutside, nodeId)
}
