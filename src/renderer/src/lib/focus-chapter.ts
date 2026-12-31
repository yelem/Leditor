/** A chapter that takes the cursor once it is loaded: one just made to write in. */
let wanted: string | null = null

export const focusChapter = (docId: string): void => void (wanted = docId)

export function takesFocus(docId: string): boolean {
  if (wanted !== docId) return false
  wanted = null
  return true
}
