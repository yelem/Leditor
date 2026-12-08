/**
 * Pictures in chapters.
 *
 * A picture is stored once per project as images/<hash>.<ext> (the name is a
 * hash of the bytes, so the same picture pasted twice is one file and a file
 * never changes once written). The document keeps only that relative path.
 *
 * The renderer shows a picture through the app's own scheme:
 * leditor-img://<project key>/<file>. The key stands for the project folder
 * so that no local path ends up in the page or on the clipboard; main maps it
 * back to one of the projects it opened.
 */

export const IMAGE_SCHEME = 'leditor-img'

/** File name inside images/: hash plus extension. Nothing else is served. */
export const IMAGE_FILE_PATTERN = /^[a-f0-9]{16,64}\.(?:png|jpg)$/

/** Stored form of a picture's src: `images/<file>`. */
export const IMAGE_SRC_PATTERN = /^images\/([a-f0-9]{16,64}\.(?:png|jpg))$/

/** Formats a picture is kept in: every export target reads both. */
export type ImageMime = 'image/png' | 'image/jpeg'

/** Largest picture accepted, bytes. */
export const MAX_IMAGE_BYTES = 40 * 1024 * 1024

export interface SavedImage {
  /** `images/<file>` — what the document stores. */
  src: string
  /** Pixel size of the picture. */
  width: number
  height: number
}

/**
 * Short stable key for a project folder (FNV-1a, two 32-bit lanes). Not a
 * secret — it only keeps the path itself out of URLs.
 */
export function projectImageKey(projectPath: string): string {
  let a = 0x811c9dc5
  let b = 0x01000193 ^ 0x5bd1e995
  for (let i = 0; i < projectPath.length; i++) {
    const c = projectPath.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193) >>> 0
    b = Math.imul(b ^ c, 0x01000193 + 2) >>> 0
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0')
}

/** Display URL of a stored picture in a given project. */
export function imageUrl(projectPath: string, src: string): string | null {
  const m = IMAGE_SRC_PATTERN.exec(src)
  return m ? `${IMAGE_SCHEME}://${projectImageKey(projectPath)}/${m[1]}` : null
}
