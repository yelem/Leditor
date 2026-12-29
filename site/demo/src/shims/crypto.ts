/** The part of node:crypto that the main-process code uses. */
import { sha1 } from '@noble/hashes/legacy'
import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'

const HASHES = { sha1, sha256 }

export function randomUUID(): string {
  return crypto.randomUUID()
}

export function createHash(name: keyof typeof HASHES): {
  update: (data: string | Uint8Array) => ReturnType<typeof createHash>
  digest: (encoding: 'hex') => string
} {
  const hash = HASHES[name].create()
  const api = {
    update(data: string | Uint8Array) {
      hash.update(typeof data === 'string' ? new TextEncoder().encode(data) : data)
      return api
    },
    digest: (_encoding: 'hex') => bytesToHex(hash.digest())
  }
  return api
}
