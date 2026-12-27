import type { ImportNode } from '@shared/project-types'
import type { Block, ParsedFile } from '@renderer/lib/import'
import { countWords, finishChapter, isIndented } from '@renderer/lib/import/finish'
import { type ChapterNode, type Outline, chapterTree, isServicePage, outline } from '@renderer/lib/import/split'
import { blockText } from '@renderer/lib/import/model'

/** A file read, and where its chapters are. */
export interface ReadFile {
  id: string
  parsed: ParsedFile
  outline: Outline
}

/** A row of the chapter list: a part (children) or a chapter. */
export interface PlanNode {
  key: string
  title: string
  children: PlanNode[]
  file: ReadFile
  blocks: Block[]
  words: number
  /** How the text starts. */
  snippet: string
  /** Contents and covers are left out until ticked. */
  skip: boolean
}

export const readOutline = (id: string, parsed: ParsedFile): ReadFile => ({
  id,
  parsed,
  outline: outline(parsed.blocks, parsed.title)
})

export interface PlanNames {
  before: string
  untitled: (n: number) => string
}

/** Heading levels to cut at; null leaves it to each file. */
export type SplitDepth = number | null

export function buildPlan(files: ReadFile[], depth: SplitDepth, names: PlanNames): PlanNode[] {
  const several = files.length > 1
  const wrap = (node: ChapterNode, file: ReadFile, key: string): PlanNode => {
    const children = node.children.map((c, i) => wrap(c, file, `${key}/${i}`))
    const first = node.blocks.find((b) => blockText(b).trim())
    return {
      key,
      title: node.title,
      children,
      file,
      blocks: node.blocks,
      words: children.length > 0 ? children.reduce((n, c) => n + c.words, 0) : countWords(node.blocks),
      snippet: first ? blockText(first).replace(/\s+/g, ' ').trim().slice(0, 160) : '',
      skip: isServicePage(node)
    }
  }
  return files.flatMap((file) => {
    const o = file.outline
    const fileTitle = o.title || file.parsed.name
    const nodes = chapterTree(o, Math.min(depth ?? o.depth, o.levels.length || (depth === 0 ? 0 : 1)), names).map((n, i) =>
      wrap(n, file, `${file.id}/${i}`)
    )
    // A file without chapters is one: named after the file, which usually
    // says more ("05 The road.docx") than a title left from a template.
    if (nodes.length === 1 && nodes[0].children.length === 0) {
      return [{ ...nodes[0], title: nodes[0].title || (several ? file.parsed.name : fileTitle), skip: false }]
    }
    if (!several) return nodes
    const words = nodes.reduce((n, c) => n + c.words, 0)
    return [{ key: file.id, title: fileTitle, children: nodes, file, blocks: [], words, snippet: '', skip: false }]
  })
}

/** The chapters of a plan that are ticked. `flipped`: rows whose tick the user changed. */
export const isPicked = (node: PlanNode, flipped: ReadonlySet<string>): boolean => node.skip === flipped.has(node.key)

export function planLeaves(nodes: PlanNode[]): PlanNode[] {
  return nodes.flatMap((n) => (n.children.length > 0 ? planLeaves(n.children) : [n]))
}

export type IndentMode = 'keep' | 'all' | 'none'

export function indentMode(files: ReadFile[], on: boolean): IndentMode {
  if (!on) return 'none'
  return files.some((f) => isIndented(f.parsed.blocks)) ? 'keep' : 'all'
}

/** What is sent to be written, with parts that lost all their chapters left out. */
export function toImport(
  nodes: PlanNode[],
  flipped: ReadonlySet<string>,
  indent: IndentMode,
  picture: (file: ReadFile, key: string) => { src: string; width: number; height: number } | null
): ImportNode[] {
  return nodes.flatMap((n): ImportNode[] => {
    if (n.children.length > 0) {
      const children = toImport(n.children, flipped, indent, picture)
      return children.length > 0 ? [{ type: 'folder', title: n.title, children }] : []
    }
    if (!isPicked(n, flipped)) return []
    const content = finishChapter(n.blocks, { notes: n.file.parsed.notes, picture: (key) => picture(n.file, key), indent })
    return [{ type: 'document', title: n.title, content }]
  })
}
