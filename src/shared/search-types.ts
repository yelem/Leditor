/** Project-wide full-text search (main → renderer). */

/** One occurrence, with a bit of text around it. */
export interface SearchHit {
  /** Ordinal of the match in its chapter (as the editor's find bar counts). */
  index: number
  before: string
  match: string
  after: string
}

/** Matches in one chapter. `total` is exact even when `hits` is capped. */
export interface SearchDocResult {
  docId: string
  total: number
  hits: SearchHit[]
}

export interface ProjectSearchResult {
  /** Chapters with matches, in tree order. */
  results: SearchDocResult[]
  /** Some hits were not listed (too many to show). */
  truncated: boolean
}
