import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useT } from '@renderer/lib/i18n'
import { Icon } from '@renderer/components/common/Icon'

interface FindFieldsProps {
  query: string
  caseSensitive: boolean
  onSearch: (query: string, caseSensitive: boolean) => void
  total: number
  /** From 1. */
  current: number
  onNext: () => void
  onPrev: () => void
  onReplace: (replacement: string) => void
  onReplaceAll: (replacement: string) => void
  onClose: () => void
  /** A replacement is being written. */
  busy?: boolean
  /** Under the fields. */
  children?: ReactNode
}

/** The find & replace bar itself: of one chapter (FindBar) and of the combined view. */
export function FindFields({
  query,
  caseSensitive,
  onSearch,
  total,
  current,
  onNext,
  onPrev,
  onReplace,
  onReplaceAll,
  onClose,
  busy,
  children
}: FindFieldsProps): JSX.Element {
  const t = useT()
  const [replace, setReplace] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  return (
    <div className="find">
      <div className="find__row">
        <input
          ref={inputRef}
          className="find__input"
          placeholder={t('find.placeholder')}
          value={query}
          onChange={(e) => {
            onSearch(e.target.value, caseSensitive)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              if (e.shiftKey) onPrev()
              else onNext()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              onClose()
            }
          }}
        />
        <span className="find__count">
          {query ? (total > 0 ? `${current}/${total}` : t('find.none')) : ''}
        </span>
        <button
          type="button"
          className="find__nav"
          title={t('find.prev')}
          disabled={total === 0}
          onClick={onPrev}
        >
          ▲
        </button>
        <button
          type="button"
          className="find__nav"
          title={t('find.next')}
          disabled={total === 0}
          onClick={onNext}
        >
          ▼
        </button>
        <label className="find__cs" title={t('find.caseSensitive')}>
          <input
            type="checkbox"
            checked={caseSensitive}
            onChange={(e) => onSearch(query, e.target.checked)}
          />
          Aa
        </label>
        <button type="button" className="find__close" title={t('find.close')} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>

      <div className="find__row">
        <input
          className="find__input"
          placeholder={t('find.replacePlaceholder')}
          value={replace}
          onChange={(e) => setReplace(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              onClose()
            }
          }}
        />
        <button
          type="button"
          className="find__btn"
          disabled={total === 0 || busy}
          onClick={() => onReplace(replace)}
        >
          {t('find.replace')}
        </button>
        <button
          type="button"
          className="find__btn"
          disabled={total === 0 || busy}
          onClick={() => onReplaceAll(replace)}
        >
          {t('find.replaceAll')}
        </button>
      </div>
      {children}
    </div>
  )
}
