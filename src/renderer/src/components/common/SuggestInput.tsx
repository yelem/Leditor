import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import './number-field.css'

interface SuggestInputProps {
  value: string
  onChange: (value: string) => void
  options: string[]
  placeholder?: string
  label: string
}

/** With hundreds of models the first ones are enough: typing narrows them. */
const MAX_SHOWN = 100

/** A text field that suggests values; anything else can be typed as well. */
export function SuggestInput({ value, onChange, options, placeholder, label }: SuggestInputProps): JSX.Element {
  const [open, setOpen] = useState(false)
  /** Before anything is typed the whole list is shown, whatever is chosen. */
  const [typed, setTyped] = useState(false)
  const [at, setAt] = useState(-1)
  const list = useRef<HTMLUListElement>(null)
  const words = typed ? value.toLowerCase().split(/\s+/).filter(Boolean) : []
  const shown = options.filter((o) => words.every((w) => o.toLowerCase().includes(w))).slice(0, MAX_SHOWN)
  const visible = open && shown.length > 0 && !(shown.length === 1 && shown[0] === value)

  // Over everything: a dialog that scrolls would cut it off.
  useLayoutEffect(() => {
    if (visible) list.current?.showPopover()
  }, [visible])
  useEffect(() => {
    if (visible && at >= 0) list.current?.children[at]?.scrollIntoView({ block: 'nearest' })
  }, [visible, at])

  const show = (): void => {
    if (open) return
    setOpen(true)
    setTyped(false)
    setAt(options.indexOf(value))
  }
  const pick = (o: string): void => {
    onChange(o)
    setOpen(false)
  }

  return (
    <div className="suggest">
      <input
        value={value}
        placeholder={placeholder}
        role="combobox"
        aria-label={label}
        aria-expanded={visible}
        aria-autocomplete="list"
        spellCheck={false}
        onClick={show}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          onChange(e.target.value)
          setOpen(true)
          setTyped(true)
          setAt(-1)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            if (!visible) return show()
            const by = e.key === 'ArrowDown' ? 1 : -1
            setAt((at + by + shown.length + (at < 0 && by < 0 ? 1 : 0)) % shown.length)
          } else if (e.key === 'Enter' && visible && at >= 0) {
            e.preventDefault()
            pick(shown[at])
          } else if (e.key === 'Escape' && visible) {
            // For the list only, not for the dialog around it.
            e.stopPropagation()
            e.nativeEvent.stopImmediatePropagation()
            setOpen(false)
          }
        }}
      />
      {visible && (
        <ul className="numfield__menu" role="listbox" ref={list} {...{ popover: 'manual' }}>
          {shown.map((o, n) => (
            <li key={o}>
              <button
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={n === at}
                className={`numfield__option${n === at ? ' is-active' : ''}`}
                title={o}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(o)}
              >
                <span className="suggest__text">{o}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
