import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { useT } from '@renderer/lib/i18n'
import { Icon } from '@renderer/components/common/Icon'
import { formatShortcut } from '@renderer/components/Palette/commands'
import { type FindCall, type FindOptions, REPLACE_KEYS, lastFind } from './find-options'

interface FindFieldsProps extends FindOptions {
  query: string
  onSearch: (query: string, options: FindOptions) => void
  total: number
  /** From 1. */
  current: number
  onNext: () => void
  onPrev: () => void
  onReplace: (replacement: string) => void
  onReplaceAll: (replacement: string) => void
  /** Ctrl+Z in the fields: true when a replacement was undone. */
  onUndo?: () => boolean
  onClose: () => void
  /** The cursor goes to the field again with each new call. */
  call: FindCall
  /** The field of the query is entered. */
  onEnter?: () => void
  /** A replacement is being written. */
  busy?: boolean
  /** Under the fields. */
  children?: ReactNode
}

/** A press on a button leaves the cursor in the field. */
const stay = (e: MouseEvent): void => e.preventDefault()

/** The find & replace bar itself: of one chapter (FindBar) and of the combined view. */
export function FindFields({
  query,
  caseSensitive,
  wholeWord,
  onSearch,
  total,
  current,
  onNext,
  onPrev,
  onReplace,
  onReplaceAll,
  onUndo,
  onClose,
  call,
  onEnter,
  busy,
  children
}: FindFieldsProps): JSX.Element {
  const t = useT()
  const [replacement, setReplacement] = useState(lastFind.replacement)
  const [replacing, setReplacing] = useState(lastFind.replacing || Boolean(call.replace))
  const queryRef = useRef<HTMLInputElement>(null)
  const replaceRef = useRef<HTMLInputElement>(null)
  /** Nothing has been typed since the call: the query is to be typed over. */
  const untouched = useRef(true)

  useEffect(() => {
    if (call.replace) {
      lastFind.replacing = true
      setReplacing(true)
    }
    untouched.current = true
    if (call.step && document.activeElement?.closest('.ProseMirror')) return
    // Called for from the query: on to what it is replaced with.
    const toReplace = call.replace && document.activeElement === queryRef.current && replaceRef.current
    const field = toReplace || queryRef.current
    field?.focus()
    field?.select()
  }, [call])
  // The selected word comes into the field after the call, and is selected there too.
  useEffect(() => {
    if (untouched.current && document.activeElement === queryRef.current) queryRef.current?.select()
  }, [query])

  const toggleReplacing = (): void => {
    lastFind.replacing = !replacing
    setReplacing(!replacing)
  }
  const enter = (e: KeyboardEvent, run: () => void): void => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
    e.preventDefault()
    run()
  }

  return (
    <div className="find-place">
      <div
        className="find"
        role="search"
        onKeyDown={(e) => {
          const undo = (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.code === 'KeyZ'
          if (undo && onUndo?.()) e.preventDefault()
        }}
      >
        <div className="find__field">
          <input
            ref={queryRef}
            className="find__input"
            placeholder={t('find.placeholder')}
            aria-label={t('find.placeholder')}
            spellCheck={false}
            value={query}
            onFocus={onEnter}
            onChange={(e) => {
              untouched.current = false
              onSearch(e.target.value, { caseSensitive, wholeWord })
            }}
            onKeyDown={(e) => enter(e, e.shiftKey ? onPrev : onNext)}
          />
          <span className="find__count" role="status">
            {query && total > 0 ? t('find.count', { n: current, total }) : ''}
          </span>
          <button
            type="button"
            className={`find__option find__case${caseSensitive ? ' is-active' : ''}`}
            title={t('find.caseSensitive')}
            aria-label={t('find.caseSensitive')}
            aria-pressed={caseSensitive}
            onMouseDown={stay}
            onClick={() => onSearch(query, { caseSensitive: !caseSensitive, wholeWord })}
          >
            Aa
          </button>
          <button
            type="button"
            className={`find__option find__word${wholeWord ? ' is-active' : ''}`}
            title={t('find.wholeWord')}
            aria-label={t('find.wholeWord')}
            aria-pressed={wholeWord}
            onMouseDown={stay}
            onClick={() => onSearch(query, { caseSensitive, wholeWord: !wholeWord })}
          >
            <Icon name="wholeWord" size={17} />
          </button>
        </div>
        <div className="find__nav">
          <button
            type="button"
            className="find__icon find__prev"
            title={`${t('find.prev')} (Shift+F3)`}
            aria-label={t('find.prev')}
            disabled={total === 0}
            onMouseDown={stay}
            onClick={onPrev}
          >
            <Icon name="chevronUp" />
          </button>
          <button
            type="button"
            className="find__icon find__next"
            title={`${t('find.next')} (F3)`}
            aria-label={t('find.next')}
            disabled={total === 0}
            onMouseDown={stay}
            onClick={onNext}
          >
            <Icon name="chevronDown" />
          </button>
          <button
            type="button"
            className={`find__icon find__more${replacing ? ' is-active' : ''}`}
            title={`${t('find.showReplace')} (${formatShortcut(REPLACE_KEYS)})`}
            aria-label={t('find.showReplace')}
            aria-expanded={replacing}
            onMouseDown={stay}
            onClick={toggleReplacing}
          >
            <Icon name="swap" />
          </button>
          <button type="button" className="find__icon find__close" title={t('find.close')} aria-label={t('find.close')} onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>

        {replacing && (
          <>
            <div className="find__field">
              <input
                ref={replaceRef}
                className="find__input"
                placeholder={t('find.replacePlaceholder')}
                aria-label={t('find.replacePlaceholder')}
                value={replacement}
                onChange={(e) => {
                  lastFind.replacement = e.target.value
                  setReplacement(e.target.value)
                }}
                onKeyDown={(e) => enter(e, () => total > 0 && !busy && onReplace(replacement))}
              />
            </div>
            <div className="find__acts">
              <button
                type="button"
                className="find__btn"
                title={t('find.replace')}
                aria-label={t('find.replace')}
                disabled={total === 0 || busy}
                onMouseDown={stay}
                onClick={() => onReplace(replacement)}
              >
                {t('find.one')}
              </button>
              <button
                type="button"
                className="find__btn"
                title={t('find.replaceAll')}
                aria-label={t('find.replaceAll')}
                disabled={total === 0 || busy}
                onMouseDown={stay}
                onClick={() => onReplaceAll(replacement)}
              >
                {t('find.all')}
              </button>
            </div>
          </>
        )}
        {children}
      </div>
    </div>
  )
}
