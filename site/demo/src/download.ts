import { basename } from 'node:path'
import { promises as fs } from './shims/fs'

/** Hand files of the demo's memory to the browser; several go as one archive. */
export async function downloadFiles(paths: string[]): Promise<void> {
  if (paths.length === 0) return
  if (paths.length === 1) {
    save(basename(paths[0]), new Blob([bytes(await fs.readFile(paths[0]))]))
    return
  }
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  for (const path of paths) zip.file(basename(path), await fs.readFile(path))
  save('Leditor.zip', await zip.generateAsync({ type: 'blob' }))
}

const bytes = (data: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(data)

function save(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  // The browser has taken the data by then.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
