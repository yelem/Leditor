import { type HighlightColor } from '@renderer/components/Editor/highlight'

/** Word's highlighter colors, by the nearest one of the editor. */
const WORD: Record<string, HighlightColor> = {
  yellow: 'yellow',
  darkyellow: 'orange',
  red: 'red',
  darkred: 'red',
  magenta: 'pink',
  darkmagenta: 'purple',
  blue: 'blue',
  darkblue: 'blue',
  cyan: 'teal',
  darkcyan: 'teal',
  green: 'green',
  darkgreen: 'green',
  lightgray: 'gray',
  darkgray: 'gray'
}

/** undefined: not a marker (white and black included). */
export const highlightByName = (name: string): HighlightColor | undefined => WORD[name.toLowerCase()]

/** The order Word 97 and RTF number them in. */
const INDEXED = [
  '',
  'black',
  'blue',
  'cyan',
  'green',
  'magenta',
  'red',
  'yellow',
  'white',
  'darkblue',
  'darkcyan',
  'darkgreen',
  'darkmagenta',
  'darkred',
  'darkyellow',
  'darkgray',
  'lightgray'
]
export const highlightByIndex = (n: number): HighlightColor | undefined => highlightByName(INDEXED[n] ?? '')
