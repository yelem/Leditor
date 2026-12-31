import { type Block, SUBHEADING, blockText, titleHeading } from './model'
import { joinTitle, plainTitle } from './titles'

/**
 * Where a text is cut into chapters.
 *
 * Headings of the file are used when it has them. Many manuscripts have none:
 * then lines like "Глава 5" or "Chapter 5" are found by their words.
 */

export interface ChapterNode {
  title: string
  /** A part or a book: chapters inside. */
  children: ChapterNode[]
  /** The text; a part with a text of its own keeps it here until `chapterTree` moves it down. */
  blocks: Block[]
}

const ROMAN = '(?=[IVXLC])(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})'
const PART_WORD = /^(?:часть|книга|том|частина|part|book|volume|act|акт|teil|partie|parte|część)\s+/iu
const CHAPTER_WORD =
  /^(?:глава|розділ|chapter|kapitel|chapitre|capítulo|capitolo|rozdział|kapitola|разговор|рассказ|день)\s+/iu
/** Digits, Roman numerals, and Cyrillic letters typed for Roman ones. */
const NUMBER = new RegExp(`^(?:№\\s*)?(?:\\d{1,4}|[ІVХ]+(?![\\p{L}])|${ROMAN}(?![\\p{L}]))`, 'u')
const ORDINAL_STEM =
  'перв|втор|трет|четв|пят|шест|седьм|восьм|девят|десят|двадцат|тридцат|сороков|последн|перш|друг|п.ят|шост|сьом|дев.ят|останн|\\p{L}+надцят|\\p{L}+надцат|двадцять|тридцять'
const ORDINAL = new RegExp(`^(?:двадцать |тридцать |сорок |пятьдесят )?(?:${ORDINAL_STEM})\\p{L}*`, 'iu')
const ENGLISH =
  /^(?:the )?(?:(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ]\w+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|first|second|third|fourth|fifth|last)\b/i
/** One, first, twenty-first and so on in the other languages of the program. */
const WORDS = new RegExp(
  `^(?:${[
    // Spanish and Portuguese.
    'primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa]|quint[oa]|sext[oa]|s[ée]ptim[oa]|octav[oa]|noven[oa]|(?:und|duod)?[ée]cim[oa]|d[ée]cim[oa](?:[ -]?\\p{L}+)?|vig[ée]sim[oa](?: \\p{L}+)?',
    'un[oa]?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieci\\p{L}+|veint\\p{L}+|(?:treinta|cuarenta|cincuenta)(?: y \\p{L}+)?',
    'primeir[oa]|terceir[oa]|quart[oa]|s[ée]tim[oa]|oitav[oa]|non[oa]|um|uma|dois|duas|três|quatro|sete|oito|nove|dez|onze|doze|treze|quatorze|quinze|dez[eo]\\p{L}+|(?:vinte|trinta|quarenta)(?: e \\p{L}+)?',
    // Italian.
    'prim[oa]|second[oa]|terz[oa]|sest[oa]|settim[oa]|ottav[oa]|\\p{L}+esim[oa]|uno|due|tre|quattro|cinque|sei|sette|otto|dieci|undici|dodici|tredici|quattordici|quindici|sedici|dicia\\p{L}+|diciotto|vent\\p{L}+|trent\\p{L}+',
    // French.
    'premi(?:er|ère)|seconde?|\\p{L}+ième|une?|deux|trois|quatre|cinq|six|sept|huit|neuf|dix(?:-\\p{L}+)?|onze|douze|treize|quatorze|quinze|seize|(?:vingt|trente|quarante)(?:[ -](?:et[ -])?\\p{L}+)?',
    // German.
    '(?:erst|zweit|dritt|viert|fünft|sechst|sieb(?:en)?t|acht|neunt|zehnt|elft|zwölft|\\p{L}+(?:zehnt|zigst))e[rsn]?|eins|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|\\p{L}*(?:zehn|zig)',
    // Polish.
    '(?:(?:dwudziest|trzydziest)\\p{L} )?(?:pierwsz|drug|trzeci|czwart|piąt|szóst|siódm|ósm|dziewiąt|dziesiąt|\\p{L}+nast|dwudziest|trzydziest)\\p{L}{0,2}|jeden|dwa|trzy|cztery|pięć|sześć|siedem|osiem|dziewięć|dziesięć|\\p{L}+naście|dwadzieścia(?: \\p{L}+)?'
  ].join('|')})(?![\\p{L}])`,
  'iu'
)
/** Chinese and Japanese number the word itself: 第三章, with a name after a space or a mark. */
const CJK_NUMBER = '第\\s*[0-9０-９一二三四五六七八九十百千〇零两兩]+\\s*'
const CJK_AFTER = '(?=$|[\\s　：:.．、。「『《（(—–-])'
const CJK_PART = new RegExp(`^${CJK_NUMBER}[部卷編编篇]${CJK_AFTER}`, 'u')
const CJK_CHAPTER = new RegExp(`^${CJK_NUMBER}[章回話话節节幕夜]${CJK_AFTER}`, 'u')
/** After the number: the end, a mark, or a name with a capital letter. */
const AFTER = /^(?:$|[.:)\n—–-]|\s+[\p{Lu}\d«"„“(—–-])/u

/** "Глава 5", "Chapter Five. The road": the word, a number, and nothing that goes on as a sentence. */
function numbered(text: string, word: RegExp): boolean {
  const m = word.exec(text)
  if (!m) return false
  const rest = text.slice(m[0].length)
  for (const re of [NUMBER, ORDINAL, ENGLISH, WORDS]) {
    const n = re.exec(rest)
    if (n && n[0] && AFTER.test(rest.slice(n[0].length))) return true
  }
  return false
}
/** "Часть первая" reads both ways. */
const ordinalFirst = (text: string, word: RegExp): boolean =>
  [ORDINAL, ENGLISH, WORDS].some((re) => {
    const n = re.exec(text)
    return n !== null && new RegExp(`^\\s+(?:${word.source})\\.?$`, 'iu').test(text.slice(n[0].length))
  })
const isPart = (text: string): boolean =>
  CJK_PART.test(text) || numbered(text, PART_WORD) || ordinalFirst(text, /часть|частина|книга|part|teil|partie|parte|część/)
const isChapter = (text: string): boolean =>
  CJK_CHAPTER.test(text) ||
  numbered(text, CHAPTER_WORD) ||
  ordinalFirst(text, /глава|розділ|chapter|kapitel|chapitre|capítulo|capitolo|rozdział/)
const SPECIAL =
  /^(?:пролог|эпилог|епілог|введение|вступление|вступ|предисловие|передмова|послесловие|післямова|интерлюдия|інтерлюдія|от автора|від автора|благодарности|подяки|prologue|epilogue|foreword|preface|introduction|afterword|interlude|acknowledge?ments|pr[óo]logo|ep[íi]logo|introducci[óo]n|prefacio|agradecimientos|introdução|prefácio|agradecimentos|introduzione|prefazione|ringraziamenti|épilogue|avant-propos|préface|postface|remerciements|prolog|epilog|vorwort|nachwort|einleitung|zwischenspiel|danksagung|wstęp|przedmowa|posłowie|podziękowania|序章|序幕|序言|前言|楔子|尾声|尾聲|终章|終章|後記|后记|まえがき|あとがき|プロローグ|エピローグ)(?=$|[.:：\u3000]|\s*[—–-]\s)/iu
const BARE_NUMBER = new RegExp(`^(\\d{1,3}|${ROMAN})\\.?$`)

const MAX_TITLE = 120
const SCENE_BREAK = /^\s*(?:(?:[*＊✱✻❋⁂†◆◇•●○■□☆★~]\s*){1,9}|(?:[-–—_=]\s*){3,}|#{1,3})\s*$/u

/** Text length of blocks, for telling a part's epigraph from a chapter. */
const textLength = (blocks: Block[]): number => blocks.reduce((n, b) => n + blockText(b).length, 0)

const roman = (s: string): number => {
  const v: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 }
  let sum = 0
  for (let i = 0; i < s.length; i++) sum += v[s[i]] < (v[s[i + 1]] ?? 0) ? -v[s[i]] : v[s[i]]
  return sum
}

const lineOf = (b: Block): string => blockText(b).replace(/[ \u00a0]+/g, ' ').trim()

/** Bold all through: how titles look in manuscripts without styles. */
const isBold = (b: Block): boolean =>
  (b.content?.length ?? 0) > 0 &&
  b.content!.every((n) => n.type === 'hardBreak' || !n.text?.trim() || n.marks?.some((m) => m.type === 'bold'))

/** Turn paragraphs that read as chapter titles into headings. */
function findHeadings(blocks: Block[]): Block[] {
  const candidate = (b: Block): string | null => {
    if (b.type !== 'paragraph' && b.type !== 'heading') return null
    const text = lineOf(b)
    return text && text.length <= MAX_TITLE ? text : null
  }
  const levels = new Map<number, number>()
  let chapters = 0
  blocks.forEach((b, i) => {
    const text = candidate(b)
    if (!text) return
    if (isPart(text)) levels.set(i, 1)
    else if (isChapter(text)) {
      levels.set(i, 2)
      chapters++
    } else if (SPECIAL.test(text)) levels.set(i, 2)
  })

  // Numbers alone: only when they really count 1, 2, 3.
  if (chapters === 0) {
    let expect = 1
    const hits: number[] = []
    blocks.forEach((b, i) => {
      const m = BARE_NUMBER.exec(candidate(b) ?? '')
      if (!m) return
      const n = /^\d/.test(m[1]) ? Number(m[1]) : roman(m[1])
      // A new part may count from one again.
      if (n === expect || (n === 1 && hits.length > 1)) {
        hits.push(i)
        expect = n + 1
      }
    })
    if (hits.length > 1) for (const i of hits) levels.set(i, 2)
  }

  // Short bold lines, each followed by plain text.
  if (levels.size === 0) {
    const hits = blocks.flatMap((b, i) => {
      const text = candidate(b)
      if (!text || text.length > 80 || !isBold(b) || /[,;…]$/.test(text)) return []
      const next = blocks.slice(i + 1).find((n) => lineOf(n))
      return next && !isBold(next) ? [i] : []
    })
    if (hits.length > 1) for (const i of hits) levels.set(i, 2)
  }
  if (levels.size === 0) return blocks

  // A table of contents typed at the start lists the same titles once more:
  // the ones without a text, met again later, are its lines.
  const key = (i: number): string => plainTitle(lineOf(blocks[i]).replace(/[\s.…]*\d+$/, (m) => (/[.…]{2}|\t/.test(m) ? '' : m)))
  const at = [...levels.keys()].sort((a, b) => a - b)
  const later = new Set<string>()
  const contents = new Set<number>()
  for (let k = at.length - 1; k >= 0; k--) {
    const i = at[k]
    const end = at[k + 1] ?? blocks.length
    if (textLength(blocks.slice(i + 1, end)) === 0 && later.has(key(i))) contents.add(i)
    later.add(key(i))
  }

  return blocks.flatMap((b, i) => {
    if (contents.has(i)) return []
    const level = levels.get(i)
    if (level) return [titleHeading(level, blockText(b))]
    // Headings of the file, if any, are below the found ones.
    return [b.type === 'heading' ? { ...b, attrs: { level: SUBHEADING } } : b]
  })
}

/** Scene breaks typed as "***", and empty lines, brought to one form. */
export function tidyBlocks(blocks: Block[]): Block[] {
  const out: Block[] = []
  const isEmpty = (b: Block | undefined): boolean => b?.type === 'paragraph' && !b.content?.length
  // Empty lines between all paragraphs are spacing; a few mean a pause.
  const empty = blocks.filter((b, i) => isEmpty(b) && !isEmpty(blocks[i - 1])).length
  const full = blocks.length - blocks.filter(isEmpty).length
  const keepEmpty = empty < full * 0.2

  for (const b of blocks) {
    const last = out[out.length - 1]
    if (isEmpty(b)) {
      if (keepEmpty && last && !isEmpty(last) && last.type !== 'horizontalRule' && last.type !== 'heading') out.push(b)
      continue
    }
    const text = b.type === 'paragraph' || b.type === 'heading' ? blockText(b) : ''
    const rule = b.type === 'horizontalRule' || (text !== '' && SCENE_BREAK.test(text))
    if (rule || b.type === 'heading' || b.type === 'pageBreak') {
      while (isEmpty(out[out.length - 1])) out.pop()
      if (rule) {
        const before = out[out.length - 1]
        if (before && before.type !== 'horizontalRule' && before.type !== 'heading') out.push({ type: 'horizontalRule' })
        continue
      }
    }
    out.push(b)
  }
  while (isEmpty(out[out.length - 1]) || out[out.length - 1]?.type === 'horizontalRule') out.pop()
  return out
}

/** A text ready to be cut: its headings in order of depth. */
export interface Outline {
  title: string
  blocks: Block[]
  /** Heading levels present, the highest first. */
  levels: number[]
  /** How many of them to cut at, unless the user says otherwise. */
  depth: number
}

const levelOf = (b: Block): number => Number(b.attrs?.level ?? 1)
const headingsOf = (blocks: Block[]): Block[] => blocks.filter((b) => b.type === 'heading' && levelOf(b) < SUBHEADING)

export function outline(source: Block[], fileTitle: string): Outline {
  let blocks = tidyBlocks(source)
  let title = /^(?:unknown|untitled|без названия|без назви|(?:документ|document|doc) ?\d*|microsoft word\b.*)$/i.test(fileTitle) ? '' : fileTitle
  if (headingsOf(blocks).length <= 1) blocks = findHeadings(blocks)

  // One heading above all others, right at the start, is the title of the book.
  const heads = headingsOf(blocks)
  const first = heads[0]
  if (first && heads.length > 1) {
    const top = levelOf(first)
    const at = blocks.indexOf(first)
    const next = blocks.indexOf(heads[1])
    const text = lineOf(first).replace(/\n/g, ' ')
    const alone = heads.every((h) => h === first || levelOf(h) > top)
    const isName = title !== '' && plainTitle(text) === plainTitle(title)
    if ((alone || isName) && at <= 5 && textLength(blocks.slice(0, next)) - text.length < 300) {
      if (isName || !(isPart(text) || isChapter(text) || SPECIAL.test(text))) {
        if (!title) title = text
        blocks = blocks.filter((b) => b !== first)
      }
    }
  }

  // Or one short line before the first chapter.
  const start = blocks.findIndex((b) => b.type === 'heading' && levelOf(b) < SUBHEADING)
  const ahead = blocks.slice(0, Math.max(0, start)).filter((b) => b.type !== 'horizontalRule')
  const line = ahead.length === 1 && ahead[0].type === 'paragraph' ? lineOf(ahead[0]).replace(/\n/g, ' ') : ''
  if (line && line.length <= 100 && (!title || plainTitle(line) === plainTitle(title))) {
    title = title || line
    blocks = blocks.slice(start)
  }

  const levels = [...new Set(headingsOf(blocks).map(levelOf))].sort((a, b) => a - b)
  return { title, blocks, levels, depth: chooseDepth(blocks, levels) }
}

/** How deep chapters are: "Part" holds chapters, "Chapter" is one. */
function chooseDepth(blocks: Block[], levels: number[]): number {
  if (levels.length === 0) return blocks.some((b) => b.type === 'pageBreak') ? 1 : 0
  let depth = 1
  while (depth < levels.length && depth < 4) {
    const level = levels[depth - 1]
    const inner = levels[depth]
    let own = 0
    let below = 0
    let holders = 0
    let innerCount = 0
    let part = 0
    let chapter = 0
    let total = 0
    let state: 'out' | 'own' | 'below' = 'out'
    for (const b of blocks) {
      if (b.type === 'heading') {
        const l = levelOf(b)
        const text = lineOf(b)
        if (l <= level) {
          state = l === level ? 'own' : 'out'
          if (l === level) {
            total++
            if (isPart(text)) part++
            else if (isChapter(text)) chapter++
          }
        } else if (l === inner && state !== 'out') {
          innerCount++
          if (state === 'own') holders++
          state = 'below'
        }
        continue
      }
      const n = blockText(b).length
      if (state === 'own') own += n
      else if (state === 'below') below += n
    }
    if (chapter > 0 && chapter >= total * 0.3) break
    // Named parts, or headings with next to no text of their own above long pieces.
    const holds = holders >= total * 0.5 && own < below * 0.15 && innerCount > holders && below / Math.max(1, innerCount) > 1500
    if (!(part > 0 && innerCount > 0) && !holds) break
    depth++
  }
  return depth
}

/** Cut at the first `depth` heading levels; what is deeper stays in the text. */
export function chapterTree(o: Outline, depth: number, names: { before: string; untitled: (n: number) => string }): ChapterNode[] {
  const cut = o.levels.slice(0, depth)
  const root: ChapterNode = { title: '', children: [], blocks: [] }
  const path: ChapterNode[] = [root]
  let pages = 0
  let prev: ChapterNode | null = null
  let prevLevel = 0
  for (const b of o.blocks) {
    if (b.type === 'pageBreak') {
      if (depth === 0 || path.length > 2) continue
      if (o.levels.length === 0) {
        const node: ChapterNode = { title: names.untitled(++pages + 1), children: [], blocks: [] }
        root.children.push(node)
        path.splice(1, path.length, node)
      }
      continue
    }
    const at = b.type === 'heading' ? cut.indexOf(levelOf(b)) : -1
    if (at < 0) {
      path[path.length - 1].blocks.push(b)
      continue
    }
    const title = joinTitle(blockText(b).split('\n'))
    // "Глава 5" and its name as two headings of one level.
    if (prev && prev.blocks.length === 0 && prevLevel === at && /^(?:\S+\s+\S+|第\S+)$/.test(prev.title) && isChapter(prev.title) && !isChapter(title) && !SPECIAL.test(title)) {
      prev.title = joinTitle([prev.title, title])
      prev = null
      continue
    }
    const node: ChapterNode = { title: title || names.untitled(root.children.length + 1), children: [], blocks: [] }
    // A chapter before the first part goes to the top.
    path.length = Math.min(path.length, at + 1)
    path[path.length - 1].children.push(node)
    path.push(node)
    prev = node
    prevLevel = at
  }

  const settle = (node: ChapterNode): ChapterNode => {
    const blocks = trimBlocks(node.blocks)
    const children = node.children.map(settle)
    // The text a part opens with becomes its first chapter.
    if (children.length > 0 && blocks.length > 0) {
      return { title: node.title, blocks: [], children: [{ title: node.title, blocks, children: [] }, ...children] }
    }
    return { title: node.title, blocks, children }
  }
  const out = root.children.map(settle)
  const before = trimBlocks(root.blocks)
  // Before the first chapter: a title page repeating the title is dropped.
  if (before.length > 0 && !(out.length > 0 && plainTitle(before.map(blockText).join('')) === plainTitle(o.title) && o.title)) {
    const only = out.length === 0
    const paged = !only && o.levels.length === 0
    out.unshift({ title: only ? '' : paged ? names.untitled(1) : names.before, blocks: before, children: [] })
  }
  return out
}

function trimBlocks(blocks: Block[]): Block[] {
  const idle = (b: Block): boolean => b.type === 'horizontalRule' || (b.type === 'paragraph' && !b.content?.length)
  let [from, to] = [0, blocks.length]
  while (from < to && idle(blocks[from])) from++
  while (to > from && idle(blocks[to - 1])) to--
  return blocks.slice(from, to)
}

/** A list of the chapters, or only a cover: not a chapter to write in. */
export const isServicePage = (node: ChapterNode): boolean =>
  /^(?:table of contents|contents|оглавление|содержание|зміст|cover|обложка|обкладинка|title page|титульный лист)$/i.test(
    node.title.trim()
  ) ||
  (node.blocks.length > 0 && node.children.length === 0 && node.blocks.every((b) => b.type === 'image'))

/** Every chapter of a tree, parts themselves left out. */
export function leaves(nodes: ChapterNode[]): ChapterNode[] {
  return nodes.flatMap((n) => (n.children.length > 0 ? leaves(n.children) : [n]))
}
