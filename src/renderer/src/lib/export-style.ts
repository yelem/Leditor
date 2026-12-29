import { type ExportStyle, DEFAULT_EXPORT_STYLE, pxToPt } from '@shared/export-types'
import type { ProjectSettings } from '@shared/project-types'

/** Typography of an exported file as in the editor's writing area. */
export const editorExportStyle = (settings: ProjectSettings): ExportStyle => ({
  ...DEFAULT_EXPORT_STYLE,
  fontFamily: settings.fontFamily,
  fontSizePt: pxToPt(settings.fontSize),
  lineHeight: settings.lineHeight,
  firstLineIndent: Boolean(settings.firstLineIndent)
})
