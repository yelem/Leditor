import type { ProjectSettings } from '@shared/project-types'

/** Classes of a page of text: how its paragraphs are set apart. */
export const pageClass = (settings: ProjectSettings): string =>
  `editor__page${settings.firstLineIndent ? ' is-indented' : ''}${settings.paragraphSpacing ? ' is-spaced' : ''}`
