import { type CardFieldDef, type CardKind, BUILTIN_FIELDS } from '@shared/card-types'
import type { TranslationKey, Translator } from '@renderer/lib/i18n'
import type { IconName } from '@renderer/components/common/Icon'

export const KIND_ICONS: Record<CardKind, IconName> = {
  character: 'person',
  place: 'place',
  item: 'item',
  event: 'event'
}

const BUILTIN = new Set(Object.values(BUILTIN_FIELDS).flat())

/** A field's own name, or the translated one of a built-in field. */
export const fieldLabel = (t: Translator, field: CardFieldDef): string =>
  field.label?.trim() || t(BUILTIN.has(field.id) ? (`card.field.${field.id}` as TranslationKey) : 'kinds.newField')
