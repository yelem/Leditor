import type { BackupReason } from '@shared/backup-types'
import type { TranslationKey } from '@shared/i18n'

export const REASON_KEYS: Record<BackupReason, TranslationKey> = {
  open: 'backups.reasonOpen',
  close: 'backups.reasonClose',
  interval: 'backups.reasonInterval',
  manual: 'backups.reasonManual',
  'pre-restore': 'backups.reasonPreRestore',
  outside: 'backups.reasonOutside',
  replace: 'backups.reasonReplace'
}

export function formatDate(iso: string, locale: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString(locale, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}
