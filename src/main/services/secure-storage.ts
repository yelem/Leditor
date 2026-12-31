import { safeStorage } from 'electron'

/**
 * Whether the system keeps secrets for the program. On Linux without a keyring
 * Electron still encrypts, with a password that is in its source code
 * (`basic_text`): that protects nothing, so nothing is saved then.
 */
export function canKeepSecrets(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false
  return process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'
}
