/**
 * The tree of an imported book: what the renderer read from a file, checked
 * and given ids. Pure, no disk access.
 */

import type { DocumentContent, TreeNode } from '@shared/project-types'
import { createEmptyDocument } from '@shared/project-types'
import { createNode } from './project-model'

const MAX_NODES = 5000
const MAX_DEPTH = 8
const MAX_TITLE = 300

export interface ImportedTree {
  nodes: TreeNode[]
  /** Text of every new chapter, by its id, in reading order. */
  contents: Array<{ id: string; content: DocumentContent }>
}

export function cleanTitle(raw: unknown, fallback: string): string {
  const text = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim() : ''
  return text.length > MAX_TITLE ? `${text.slice(0, MAX_TITLE - 1).trim()}…` : text || fallback
}

/** Throws on anything that is not a tree of folders and chapters of a sane size. */
export function buildImportTree(raw: unknown, untitled: string): ImportedTree {
  const contents: ImportedTree['contents'] = []
  let count = 0
  const build = (list: unknown, depth: number): TreeNode[] => {
    if (!Array.isArray(list) || depth > MAX_DEPTH) throw new Error('Invalid import')
    return list.map((item: { type?: unknown; title?: unknown; children?: unknown; content?: unknown }) => {
      if (!item || typeof item !== 'object' || ++count > MAX_NODES) throw new Error('Invalid import')
      const title = cleanTitle(item.title, untitled)
      if (item.type === 'folder') {
        return { ...createNode('folder', title), children: build(item.children ?? [], depth + 1) }
      }
      if (item.type !== 'document') throw new Error('Invalid import')
      const node = createNode('document', title)
      const doc = item.content as DocumentContent | undefined
      const valid = doc?.type === 'doc' && Array.isArray(doc.content)
      contents.push({ id: node.id, content: valid ? { type: 'doc', content: doc.content } : createEmptyDocument() })
      return node
    })
  }
  return { nodes: build(raw, 0), contents }
}
