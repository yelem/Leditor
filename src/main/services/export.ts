/**
 * Export orchestration: assembles the units (files) per the chosen
 * granularity and writes them to the chosen folder in the requested format.
 */

import { promises as fs } from 'node:fs'
import { basename, join } from 'node:path'
import { type ProseMirrorNode, type TreeNode, createEmptyDocument } from '@shared/project-types'
import {
  type ExportOptions,
  type ExportResult,
  type ExportStyle,
  DEFAULT_EXPORT_STYLE,
  pxToPt
} from '@shared/export-types'
import { getSettings } from './settings'
import { tMain } from '../i18n'
import { readDocument, readManifest } from './storage'
import { type ImageAsset, readImage } from './images'
import {
  buildDocx,
  buildEpub,
  buildFb2,
  type ExportSection,
  type ExportUnit
} from './export-convert'

/**
 * Load every picture the units use and drop the image nodes whose file is
 * missing or unreadable, so the converters only ever see pictures they have.
 */
async function loadPictures(projectPath: string, units: ExportUnit[]): Promise<Map<string, ImageAsset>> {
  const images = new Map<string, ImageAsset>()
  const missing = new Set<string>()
  const visit = async (nodes: ProseMirrorNode[] | undefined): Promise<void> => {
    for (const node of nodes ?? []) {
      if (node.type === 'image') {
        const src = typeof node.attrs?.src === 'string' ? node.attrs.src : ''
        if (images.has(src) || missing.has(src)) continue
        const asset = await readImage(projectPath, src)
        if (asset) images.set(src, asset)
        else missing.add(src)
      } else {
        await visit(node.content)
      }
    }
  }
  const prune = (nodes: ProseMirrorNode[] | undefined): ProseMirrorNode[] | undefined =>
    nodes
      ?.filter((n) => n.type !== 'image' || images.has(String(n.attrs?.src ?? '')))
      .map((n) => (n.content ? { ...n, content: prune(n.content) } : n))
  for (const unit of units) {
    for (const sec of unit.sections) await visit(sec.content.content)
  }
  if (missing.size > 0) {
    for (const unit of units) {
      for (const sec of unit.sections) sec.content = { ...sec.content, content: prune(sec.content.content) ?? [] }
    }
  }
  return images
}

/** Subtree documents in traversal order (id + title). */
function collectDocs(nodes: TreeNode[]): Array<{ id: string; title: string }> {
  const out: Array<{ id: string; title: string }> = []
  for (const n of nodes) {
    if (n.type === 'document') out.push({ id: n.id, title: n.title })
    if (n.children.length > 0) out.push(...collectDocs(n.children))
  }
  return out
}

/**
 * Selected nodes in tree order, dropping those nested inside another selected
 * node (they are exported as part of their ancestor anyway).
 */
function topLevelSelection(nodes: TreeNode[], ids: Set<string>): TreeNode[] {
  const out: TreeNode[] = []
  const walk = (list: TreeNode[]): void => {
    for (const node of list) {
      if (ids.has(node.id)) out.push(node)
      else if (node.children.length > 0) walk(node.children)
    }
  }
  walk(nodes)
  return out
}

/**
 * Turn a filesystem error into a message the user can act on: the usual case
 * is the target file still open in Word/a reader, which locks it (EBUSY on
 * Windows, EPERM/EACCES elsewhere).
 */
function writeFailure(err: unknown, filePath: string): Error {
  const code = (err as NodeJS.ErrnoException)?.code
  const file = basename(filePath)
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
    return new Error(tMain('main.errExportLocked', { file }))
  }
  if (code === 'ENOSPC') return new Error(tMain('main.errExportNoSpace'))
  if (code === 'ENOENT') return new Error(tMain('main.errExportNoDir'))
  const detail = err instanceof Error ? err.message : String(err)
  return new Error(tMain('main.errExportFailed', { file, detail }))
}

/** Write one exported file, reporting failures in plain language. */
async function writeExportFile(filePath: string, data: Buffer | string): Promise<void> {
  try {
    if (typeof data === 'string') await fs.writeFile(filePath, data, 'utf8')
    else await fs.writeFile(filePath, data)
  } catch (err) {
    throw writeFailure(err, filePath)
  }
}

/**
 * A chapter title as a file name every desktop OS accepts. Besides the
 * reserved characters, Windows refuses control characters, a trailing dot or
 * space, and device names such as CON or NUL (with any extension).
 */
function sanitizeFileName(name: string): string {
  let safe = name
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 150)
    .trim()
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(safe)) safe = `_${safe}`
  return safe || 'export'
}

export async function exportProject(
  projectPath: string,
  options: ExportOptions,
  onProgress?: (done: number, total: number) => void
): Promise<ExportResult> {
  const manifest = await readManifest(projectPath)
  // Without an explicit choice the output follows the project's writing area.
  const style: ExportStyle = options.style ?? {
    ...DEFAULT_EXPORT_STYLE,
    fontFamily: manifest.settings.fontFamily,
    fontSizePt: pxToPt(manifest.settings.fontSize),
    lineHeight: manifest.settings.lineHeight
  }
  // Author/link/language preset — the same for every exported file.
  const meta = (await getSettings()).exportMeta

  const loadSection = async (id: string, title: string): Promise<ExportSection> => ({
    title,
    content: (await readDocument(projectPath, id)) ?? createEmptyDocument()
  })

  // Build the export units.
  const units: ExportUnit[] = []

  if (options.granularity === 'project') {
    const docs = collectDocs(manifest.tree)
    const sections = await Promise.all(docs.map((d) => loadSection(d.id, d.title)))
    units.push({ title: manifest.title, sections })
  } else if (options.granularity === 'current') {
    if (options.currentDocId) {
      const docs = collectDocs(manifest.tree)
      const doc = docs.find((d) => d.id === options.currentDocId)
      if (doc) units.push({ title: doc.title, sections: [await loadSection(doc.id, doc.title)] })
    }
  } else if (options.granularity === 'selection') {
    for (const node of topLevelSelection(manifest.tree, new Set(options.nodeIds ?? []))) {
      const docs = node.type === 'folder' ? collectDocs(node.children) : [{ id: node.id, title: node.title }]
      if (docs.length === 0) continue
      const sections = await Promise.all(docs.map((d) => loadSection(d.id, d.title)))
      units.push({ title: node.title, sections })
    }
  } else if (options.granularity === 'perChapter') {
    for (const d of collectDocs(manifest.tree)) {
      units.push({ title: d.title, sections: [await loadSection(d.id, d.title)] })
    }
  } else {
    // perFolder: each top-level node becomes a separate file.
    for (const node of manifest.tree) {
      const docs = node.type === 'folder' ? collectDocs(node.children) : [{ id: node.id, title: node.title }]
      if (docs.length === 0) continue
      const sections = await Promise.all(docs.map((d) => loadSection(d.id, d.title)))
      units.push({ title: node.title, sections })
    }
  }

  const images = await loadPictures(projectPath, units)

  // Write the units to the chosen folder.
  const written: string[] = []
  const used = new Set<string>()
  onProgress?.(0, units.length)

  for (const unit of units) {
    const base = sanitizeFileName(unit.title)
    let name = `${base}.${options.format}`
    let n = 2
    while (used.has(name.toLowerCase())) {
      name = `${base} (${n}).${options.format}`
      n += 1
    }
    used.add(name.toLowerCase())
    const filePath = join(options.outputDir, name)

    if (options.format === 'docx') {
      await writeExportFile(filePath, await buildDocx(unit, style, meta, images))
    } else if (options.format === 'epub') {
      await writeExportFile(filePath, await buildEpub(unit, style, meta, images))
    } else {
      await writeExportFile(filePath, buildFb2(unit, meta, images))
    }
    written.push(filePath)
    onProgress?.(written.length, units.length)
  }

  return { files: written }
}
