// Finding chapters in a text, reading text files in old encodings, and the
// checks main makes on an imported tree.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detectEncoding } from '../../src/renderer/src/lib/import/encoding'
import { finishChapter } from '../../src/renderer/src/lib/import/finish'
import { type Block, blockText, heading, paragraph } from '../../src/renderer/src/lib/import/model'
import { type ChapterNode, chapterTree, isServicePage, outline } from '../../src/renderer/src/lib/import/split'
import { parseText } from '../../src/renderer/src/lib/import/text'
import { buildImportTree, cleanTitle } from '../../src/main/domain/import-tree'

const NAMES = { before: 'before', untitled: (n: number) => `Untitled ${n}` }
const p = (text: string): Block => paragraph([{ type: 'text', text }])
const bold = (text: string): Block => paragraph([{ type: 'text', text, marks: [{ type: 'bold' }] }])
const h = (level: number, text: string): Block => heading(level, [{ type: 'text', text }])
const shape = (nodes: ChapterNode[]): string =>
  nodes.map((n) => (n.children.length ? `${n.title}(${shape(n.children)})` : n.title)).join(', ')
const split = (blocks: Block[], title = '', depth?: number): string => {
  const o = outline(blocks, title)
  return shape(chapterTree(o, depth ?? o.depth, NAMES))
}
const LONG = 'Слова текста идут одно за другим. '.repeat(60)

/** Encode with a table built from the decoder: Node only writes UTF-8. */
function encode(text: string, encoding: string): Uint8Array {
  const table = new Map<string, number>()
  for (let b = 0; b < 256; b++) table.set(new TextDecoder(encoding).decode(Uint8Array.of(b)), b)
  return Uint8Array.from([...text], (c) => table.get(c) ?? 63)
}

test('titles are found by their words, whatever they look like', () => {
  for (const title of [
    'Глава 1', 'ГЛАВА ПЕРВАЯ', 'Глава 12. Дорога', 'Глава V', 'Глава двадцать первая', 'Глава 3 Дорога домой', 'Розділ 7',
    "Розділ п'ятий", 'Chapter 5', 'CHAPTER TWENTY-ONE', 'Chapter One: The Road', 'Пролог', 'Эпилог. Много лет спустя', 'Первая глава', 'Глава № 4'
  ]) {
    assert.equal(split([p('Начало.'), p('Ещё.'), p(title), p('Текст.')]), `before, ${title}`)
  }
})

test('sentences that only begin like a title are text', () => {
  for (const text of [
    'Глава семьи вошёл в дом.', 'Глава 3 была самой трудной.', 'Книга лежала на столе.', 'Part of me wanted to stay.',
    'Book I loved was gone.', 'День первый прошёл спокойно, а потом началось.', 'Chapter and verse.', 'Часть 2 из них ушла.', 'Введение в должность прошло тихо.'
  ]) {
    assert.equal(split([p('Начало.'), p(text), p('Текст.')]), '', text)
  }
})

test('parts hold chapters; a part with its own text keeps it as a first chapter', () => {
  const blocks = [p('Часть первая'), p('Эпиграф.'), p('Глава 1'), p('Т.'), p('Глава 2'), p('Т.'), p('Часть вторая'), p('Глава 3'), p('Т.')]
  assert.equal(split(blocks), 'Часть первая(Часть первая, Глава 1, Глава 2), Часть вторая(Глава 3)')
})

test('numbers alone are titles only when they count', () => {
  assert.equal(split([p('1'), p('А.'), p('2'), p('Б.'), p('3'), p('В.')]), '1, 2, 3')
  assert.equal(split([p('I.'), p('А.'), p('II.'), p('Б.')]), 'I., II.')
  assert.equal(split([p('Т.'), p('17'), p('А.'), p('4'), p('Б.')]), '')
})

test('short bold lines are titles when nothing better is there', () => {
  assert.equal(split([bold('Дорога'), p('Т.'), bold('Дом'), p('Т.')]), 'Дорога, Дом')
  assert.equal(split([bold('Стой!'), p('Т.')]), '')
})

test('a typed table of contents does not make empty chapters', () => {
  const toc = [p('Содержание'), p('Глава 1. Дорога ..... 3'), p('Глава 2. Дом ..... 40')]
  assert.equal(split([...toc, p('Глава 1. Дорога'), p('Т.'), p('Глава 2. Дом'), p('Т.')], 'К'), 'before, Глава 1. Дорога, Глава 2. Дом')
})

test('one heading above the others is the title of the book', () => {
  const o = outline([h(1, 'Маяк'), h(2, 'Дорога'), p('Т.'), h(2, 'Дом'), p('Т.')], '')
  assert.equal(o.title, 'Маяк')
  assert.equal(shape(chapterTree(o, o.depth, NAMES)), 'Дорога, Дом')
})

test('headings inside chapters stay in the text, named parts and containers do not', () => {
  const chapter = (n: number): Block[] => [h(1, `Глава ${n}`), h(2, 'Утро'), p(LONG), h(2, 'Вечер'), p(LONG), h(2, 'Ночь'), p(LONG)]
  assert.equal(split([...chapter(1), ...chapter(2)]), 'Глава 1, Глава 2')
  const part = (t: string): Block[] => [h(1, t), h(2, `${t} раз`), p(LONG), h(2, `${t} два`), p(LONG), h(2, `${t} три`), p(LONG)]
  assert.equal(split([...part('Север'), ...part('Юг')]), 'Север(Север раз, Север два, Север три), Юг(Юг раз, Юг два, Юг три)')
  assert.equal(split([...part('Север'), ...part('Юг')], '', 1), 'Север, Юг')
})

test('a chapter number and its name in two headings are one title', () => {
  assert.equal(split([h(2, 'Глава 1'), h(2, 'Дорога'), p('Т.'), h(2, 'Глава 2'), h(2, 'Дом'), p('Т.')]), 'Глава 1. Дорога, Глава 2. Дом')
})

test('no text is lost, however it is cut', () => {
  const blocks = [p('Автор'), p('Название'), h(1, 'А'), p('1.'), h(2, 'Б'), p('2.'), h(3, 'В'), p('3.'), h(1, 'Г'), h(2, 'Д'), p('4.')]
  const text = (nodes: ChapterNode[]): string => nodes.map((n) => n.blocks.map(blockText).join('') + text(n.children)).join('')
  const o = outline(blocks, '')
  for (let depth = 0; depth <= 3; depth++) {
    const got = text(chapterTree(o, depth, NAMES))
    for (const s of ['Автор', 'Название', '1.', '2.', '3.', '4.']) assert.ok(got.includes(s), `${s} at depth ${depth}`)
  }
})

test('scene breaks and empty lines', () => {
  const o = outline([p('А.'), p('* * *'), p('Б.'), { type: 'paragraph' }, p('В.'), p('Г.'), p('Д.'), p('Е.'), p('***')], '')
  assert.deepEqual(o.blocks.map((b) => (b.type === 'horizontalRule' ? '-' : blockText(b))), ['А.', '-', 'Б.', '', 'В.', 'Г.', 'Д.', 'Е.'])
  const spaced = outline([p('А.'), { type: 'paragraph' }, p('Б.'), { type: 'paragraph' }, p('В.')], '')
  assert.equal(spaced.blocks.length, 3, 'spacing between all paragraphs is dropped')
})

test('contents and covers are not ticked', () => {
  const page = (title: string, blocks: Block[]): ChapterNode => ({ title, blocks, children: [] })
  assert.ok(isServicePage(page('Содержание', [p('Глава 1')])))
  assert.ok(isServicePage(page('x', [{ type: 'image', attrs: { src: 'import:a' } }])))
  assert.ok(!isServicePage(page('Содержание жизни', [p('Т.')])))
})

test('encodings are told apart', () => {
  const ru = 'Однажды весною, в час небывало жаркого заката, в Москве появились двое граждан. — «Да», — сказал он.'
  const uk = 'Як умру, то поховайте мене на могилі, серед степу широкого, на Вкраїні милій, щоб лани широкополі.'
  for (const text of [ru, uk]) {
    for (const enc of ['windows-1251', 'koi8-u', 'x-mac-cyrillic', ...(text === ru ? ['ibm866'] : [])]) {
      const got = new TextDecoder(detectEncoding(encode(text, enc))).decode(encode(text, enc))
      assert.equal(got.replace(/[^а-яіїєґё]/gi, ''), text.replace(/[^а-яіїєґё]/gi, ''), enc)
    }
    assert.equal(detectEncoding(new TextEncoder().encode(text)), 'utf-8')
    const wide = new Uint8Array(new Uint16Array([...text].map((c) => c.charCodeAt(0))).buffer)
    assert.equal(detectEncoding(wide), 'utf-16le')
  }
  assert.equal(detectEncoding(encode('The café was déjà vu, naïve and rosé all day long, said Zoë.', 'windows-1252')), 'windows-1252')
})

test('a text cut to a fixed width gets its paragraphs back', () => {
  const lines = [
    '  Однажды весною, в час небывало жаркого заката, в Москве, на',
    'Патриарших прудах, появились двое граждан. Первый из них, оде-',
    'тый в летнюю серенькую пару, был маленького роста, упитан, лыс,',
    'свою приличную шляпу пирожком нёс в руке, а на хорошо выбритом',
    'лице его помещались сверхъестественных размеров очки в чёрной',
    'роговой оправе.',
    '  Второй, плечистый, рыжеватый, вихрастый молодой человек в',
    'заломленной на затылок клетчатой кепке, был в ковбойке, жёваных',
    'белых брюках и в чёрных тапочках.'
  ]
  const made = parseText('t', new TextEncoder().encode(lines.join('\r\n'))).blocks
  assert.equal(made.length, 2)
  assert.ok(blockText(made[0]).includes('них, одетый в летнюю'))
  assert.equal(made[1].attrs?.indent, true)
})

test('a chapter as the editor stores it', () => {
  const notes = new Map([['a', [p('Пояснение.')]], ['gone', []]])
  const ref = (id: string): Block => ({ type: 'text', text: '*', marks: [{ type: 'noteRef', attrs: { id } }] })
  const doc = finishChapter(
    [paragraph([{ type: 'text', text: 'Текст' }, ref('a'), ref('gone')], null, true), h(5, 'Внутри'), { type: 'image', attrs: { src: 'import:x' } }],
    { notes, picture: () => null, indent: 'keep' }
  )
  assert.deepEqual(doc.content, [
    { type: 'paragraph', content: [{ type: 'text', text: '\tТекст' }, { type: 'text', text: '[1]', marks: [{ type: 'superscript' }] }] },
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Внутри' }] },
    { type: 'horizontalRule' },
    { type: 'paragraph', content: [{ type: 'text', text: '[1] ' }, { type: 'text', text: 'Пояснение.' }] }
  ])
})

test('main checks the tree it is given', () => {
  const doc = { type: 'doc', content: [{ type: 'paragraph' }] }
  const { nodes, contents } = buildImportTree(
    [{ type: 'folder', title: ' Часть\n1 ', children: [{ type: 'document', title: '', content: doc, id: '../../x' }] }],
    'Untitled'
  )
  assert.equal(nodes[0].title, 'Часть 1')
  assert.equal(nodes[0].children[0].title, 'Untitled')
  assert.match(nodes[0].children[0].id, /^[0-9a-f-]{36}$/, 'ids are made here')
  assert.equal(contents[0].id, nodes[0].children[0].id)
  assert.equal(cleanTitle('а'.repeat(1000), '').length, 300)
  let deep: unknown = { type: 'document', title: 'x' }
  for (let i = 0; i < 20; i++) deep = { type: 'folder', title: 'x', children: [deep] }
  for (const bad of [null, 'x', [null], [{ type: 'canvas', title: 'x' }], [deep]]) assert.throws(() => buildImportTree(bad, 'U'))
})
