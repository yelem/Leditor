// Stand-in for the electron module in unit tests: a temp userData folder and
// a reversible fake "encryption" (tests check that nothing is stored as
// plain text by looking for the marker prefix).
import * as os from 'node:os'
import * as path from 'node:path'

const userData = path.join(process.env.LEDITOR_AI_UNIT_TMP ?? os.tmpdir(), 'udata')

export const app = {
  getPath: (): string => userData
}

export const fakeCipher = { available: true }

export const safeStorage = {
  isEncryptionAvailable: (): boolean => fakeCipher.available,
  encryptString: (s: string): Buffer => Buffer.from('ENC:' + Buffer.from(s).toString('base64')),
  decryptString: (b: Buffer): string => Buffer.from(b.toString().slice(4), 'base64').toString()
}

export const shell = {
  openExternal: async (): Promise<void> => undefined
}

export const ipcMain = { handle: (): void => undefined }

export const protocol = { registerSchemesAsPrivileged: (): void => undefined, handle: (): void => undefined }
