/**
 * Full-text search across every chapter of a project.
 *
 * Matches are counted exactly the way the editor's find bar counts them (text
 * nodes joined without separators, case folded with toLowerCase,
 * non-overlapping), so "match n" here is match n in the editor too and a hit
 * can be opened right on its spot.
 *
 * Chapter texts are cached by file identity (mtime + size), like the word
 * counts: typing a query re-reads only chapters that changed on disk.
 */

import { promises as fs } from 'node:fs'
import type { DocumentContent, ProseMirrorNode } from '@shared/project-types'
import type { ProjectSearchResult, SearchDocResult } from '@shared/search-types'
import { documentFilePath, readDocument } from './storage'

/** Hits listed per chapter and in total; counts stay exact beyond them. */
const MAX_HITS_PER_DOC = 50
const MAX_HITS_TOTAL = 500
/** Context shown on each side of a hit, in characters. */
const CONTEXT = 40

interface DocText {
  /** Text nodes joined without separators — what the editor searches. */
  joined: string
  /** Offsets in `joined` where a new block starts (shown as spaces in snippets). */
  breaks: Set<number>
}

interface Entry {
  mtimeMs: number
  size: number
  text: DocText
}

const cache = new Map<string, Map<string, Entry>>()

function extract(content: DocumentContent): DocText {
  const parts: string[] = []
  const breaks = new Set<number>()
  let length = 0
  const walk = (nodes: ProseMirrorNode[]): void => {
    for (const node of nodes) {
      if (typeof node.text === 'string') {
        parts.push(node.text)
        length += node.text.length
      } else if (node.type !== 'text' && length > 0) {
        // Any non-text node (paragraph, heading, hard break…) separates words.
        breaks.add(length)
      }
      if (node.content) walk(node.content)
    }
  }
  walk(content.content ?? [])
  return { joined: parts.join(''), breaks }
}

async function documentText(projectPath: string, docId: string): Promise<DocText | null> {
  let map = cache.get(projectPath)
  if (!map) {
    // Keep only the project being searched: texts of others are dead weight.
    cache.clear()
    map = new Map()
    cache.set(projectPath, map)
  }
  let st: { mtimeMs: number; size: number }
  try {
    st = await fs.stat(documentFilePath(projectPath, docId))
  } catch {
    map.delete(docId)
    return null
  }
  const hit = map.get(docId)
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.text
  const content = await readDocument(projectPath, docId)
  if (!content) return null
  const text = extract(content)
  map.set(docId, { mtimeMs: st.mtimeMs, size: st.size, text })
  return text
}

/** Part of the text with block boundaries turned into spaces, whitespace collapsed. */
function slice(text: DocText, from: number, to: number, leadingBreak = false): string {
  let out = ''
  for (let i = from; i < to; i++) {
    if ((i > from || leadingBreak) && text.breaks.has(i)) out += ' '
    out += text.joined[i]
  }
  return out.replace(/\s+/g, ' ')
}

/** Search the given chapters (in this order) for `query`. */
export async function searchProject(
  projectPath: string,
  docIds: string[],
  query: string,
  caseSensitive: boolean
): Promise<ProjectSearchResult> {
  const results: SearchDocResult[] = []
  let listed = 0
  let truncated = false
  if (!query) return { results, truncated }
  const needle = caseSensitive ? query : query.toLowerCase()

  for (const docId of docIds) {
    // An unreadable chapter must not break the search in the others.
    const text = await documentText(projectPath, docId).catch(() => null)
    if (!text || text.joined.length === 0) continue
    const hay = caseSensitive ? text.joined : text.joined.toLowerCase()
    // Same guard as the editor: offsets must stay aligned with the original.
    if (hay.length !== text.joined.length) continue

    const doc: SearchDocResult = { docId, total: 0, hits: [] }
    let idx = hay.indexOf(needle)
    while (idx !== -1) {
      if (doc.hits.length < MAX_HITS_PER_DOC && listed < MAX_HITS_TOTAL) {
        const start = Math.max(0, idx - CONTEXT)
        const end = Math.min(text.joined.length, idx + needle.length + CONTEXT)
        doc.hits.push({
          index: doc.total,
          before:
            (start > 0 ? '…' : '') +
            slice(text, start, idx).trimStart() +
            (text.breaks.has(idx) ? ' ' : ''),
          match: slice(text, idx, idx + needle.length),
          after:
            slice(text, idx + needle.length, end, true).trimEnd() +
            (end < text.joined.length ? '…' : '')
        })
        listed++
      } else {
        truncated = true
      }
      doc.total++
      idx = hay.indexOf(needle, idx + needle.length)
    }
    if (doc.total > 0) results.push(doc)
  }
  return { results, truncated }
}
