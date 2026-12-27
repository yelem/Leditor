import type { DocumentContent, ProseMirrorNode } from '@shared/project-types'
import { countWordsIn } from '@shared/document-text'
import { type Block, blockText } from './model'

/**
 * A chapter's blocks as the editor stores them: heading levels it has,
 * footnotes numbered and put at the end, first-line indents as the tab the
 * editor makes them with, pictures by their stored files.
 */
export function finishChapter(
  blocks: Block[],
  options: {
    notes: Map<string, Block[]>
    /** Stored picture for a key; null leaves it out. */
    picture: (key: string) => { src: string; width: number; height: number } | null
    /** 'keep': paragraphs indented in the file; 'all': every plain one; 'none'. */
    indent: 'keep' | 'all' | 'none'
  }
): DocumentContent {
  const levels = [...new Set(blocks.filter((b) => b.type === 'heading').map((b) => Number(b.attrs?.level ?? 1)))].sort(
    (a, b) => a - b
  )
  const used: string[] = []

  const convert = (n: ProseMirrorNode, top: boolean): ProseMirrorNode[] => {
    if (n.text !== undefined) {
      const ref = n.marks?.find((m) => m.type === 'noteRef')
      if (!ref) return [n]
      const id = String(ref.attrs?.id)
      if (!options.notes.get(id)?.length) return []
      if (!used.includes(id)) used.push(id)
      return [{ type: 'text', text: `[${used.indexOf(id) + 1}]`, marks: [{ type: 'superscript' }] }]
    }
    if (n.type === 'pageBreak') return []
    if (n.type === 'image') {
      const hit = options.picture(String(n.attrs?.src).replace(/^import:/, ''))
      if (!hit) return []
      const { alt, width, align } = n.attrs ?? {}
      return [{ type: 'image', attrs: { src: hit.src, alt, width, naturalWidth: hit.width, naturalHeight: hit.height, align } }]
    }
    let content = n.content?.flatMap((c) => convert(c, false))
    if (n.type === 'heading') {
      // The chapter itself has a title: headings inside start from the second level.
      const level = Math.min(3, levels.indexOf(Number(n.attrs?.level ?? 1)) + 2)
      return content?.length ? [{ type: 'heading', attrs: { level }, content }] : []
    }
    if (n.type === 'paragraph') {
      const { indent, ...attrs } = n.attrs ?? {}
      const plain = top && content && content.length > 0 && !attrs.textAlign
      if (plain && ((options.indent === 'keep' && indent) || options.indent === 'all')) {
        const [first, ...rest] = content!
        content =
          first.text !== undefined && !first.marks?.length
            ? [{ ...first, text: `\t${first.text}` }, ...rest]
            : [{ type: 'text', text: '\t' }, ...content!]
      }
      return [{ type: 'paragraph', ...(Object.keys(attrs).length > 0 ? { attrs } : {}), ...(content?.length ? { content } : {}) }]
    }
    // A container that lost everything in it goes too.
    if (n.content && !content?.length) return []
    if (n.type === 'listItem' && content?.[0].type !== 'paragraph') content = [{ type: 'paragraph' }, ...(content ?? [])]
    return [{ ...n, ...(content ? { content } : {}) }]
  }

  const out = blocks.flatMap((b) => convert(b, true))
  if (used.length > 0) {
    out.push({ type: 'horizontalRule' })
    // A note may refer to another one: the list grows while it is read.
    for (let i = 0; i < used.length; i++) {
      const [first, ...rest] = (options.notes.get(used[i]) ?? []).flatMap((b) => convert(b, false))
      const label: ProseMirrorNode = { type: 'text', text: `[${i + 1}] ` }
      if (first?.type === 'paragraph') out.push({ ...first, content: [label, ...(first.content ?? [])] }, ...rest)
      else out.push({ type: 'paragraph', content: [label] }, ...(first ? [first, ...rest] : []))
    }
  }
  return { type: 'doc', content: out.length > 0 ? out : [{ type: 'paragraph' }] }
}

/** Picture keys used in a chapter and its notes. */
export function pictureKeys(blocks: Block[]): string[] {
  const keys: string[] = []
  const walk = (n: ProseMirrorNode): void => {
    if (n.type === 'image') keys.push(String(n.attrs?.src).replace(/^import:/, ''))
    n.content?.forEach(walk)
  }
  blocks.forEach(walk)
  return keys
}

export const isIndented = (blocks: Block[]): boolean => blocks.some((b) => b.attrs?.indent === true)

export function countWords(blocks: Block[]): number {
  return blocks.reduce((n, b) => n + countWordsIn(blockText(b)), 0)
}
