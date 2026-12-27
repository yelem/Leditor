import {
  type CardFieldDef,
  type CardKind,
  type CardKindSettings,
  BUILTIN_FIELDS,
  CARD_KINDS,
  defaultCards
} from '@shared/card-types'
import { updateCards, useAssistant, useCards } from '@renderer/store'
import { useState } from 'react'
import { useT } from '@renderer/lib/i18n'
import { Icon } from '@renderer/components/common/Icon'
import { ColorButton } from '@renderer/components/Canvas/Options'
import { KIND_ICONS, fieldLabel } from './card-labels'
import { Dialog } from './Dialog'

/** Which fields the cards of each kind have, and the color of the kind. */
export function KindsDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const t = useT()
  const { kinds, cards } = useCards()
  const assistant = useAssistant()
  const [kind, setKind] = useState<CardKind>('character')
  const { color, fields } = kinds[kind]
  const [added, setAdded] = useState<string | null>(null)

  const change = (patch: Partial<CardKindSettings>): void =>
    updateCards((d) => ({ ...d, kinds: { ...d.kinds, [kind]: { ...d.kinds[kind], ...patch } } }))
  const move = (i: number, step: number): void => {
    const next = [...fields]
    ;[next[i], next[i + step]] = [next[i + step], next[i]]
    change({ fields: next })
  }
  const rename = (f: CardFieldDef, label: string): void =>
    change({ fields: fields.map((x) => (x.id === f.id ? { ...x, label } : x)) })
  const missing = BUILTIN_FIELDS[kind].filter((id) => !fields.some((f) => f.id === id))
  const used = (id: string): number => cards.filter((c) => c.kind === kind && c.fields[id]?.trim()).length

  return (
    <Dialog
      title={t('kinds.title')}
      onClose={onClose}
      footer={
        <>
          <div className="export__status">
            <button type="button" className="btn" onClick={() => change(defaultCards().kinds[kind])}>
              {t('kinds.reset')}
            </button>
          </div>
          <button type="button" className="btn btn--primary" onClick={onClose}>
            {t('settings.done')}
          </button>
        </>
      }
    >
      <div className="export__col export__col--side">
        <div className="export__card kinds__list" role="radiogroup" aria-label={t('kinds.title')}>
          {CARD_KINDS.map((k) => (
            <label key={k} className="export__radio">
              <input type="radio" name="card-kind" checked={k === kind} onChange={() => setKind(k)} />
              <Icon name={KIND_ICONS[k]} size={15} />
              <span className="export__radio-label">{t(`card.kind.${k}`)}</span>
            </label>
          ))}
        </div>
        <p className="export__caption kinds__caption">{t(assistant ? 'kinds.hint' : 'kinds.hintPlain')}</p>
      </div>
      <div className="export__col export__col--main kinds__main">
        <section>
          <div className="export__card">
            <div className="export__row">
              <span>{t('kinds.color')}</span>
              <ColorButton value={color} title={t('kinds.color')} onChange={(c) => c && change({ color: c })} />
            </div>
          </div>
        </section>
        <section>
          <h3 className="export__heading">{t('kinds.fields')}</h3>
          <div className="export__card" key={kind}>
            {fields.map((f, i) => (
              <div key={f.id} className="kinds__field">
                <input
                  className="kinds__input"
                  value={f.label ?? ''}
                  placeholder={BUILTIN_FIELDS[kind].includes(f.id) ? fieldLabel(t, { id: f.id }) : t('kinds.fieldName')}
                  aria-label={t('kinds.fieldName')}
                  maxLength={100}
                  autoFocus={f.id === added}
                  onChange={(e) => rename(f, e.target.value)}
                />
                <button type="button" className="export__icon-btn" disabled={i === 0} title={t('kinds.up')} aria-label={t('kinds.up')} onClick={() => move(i, -1)}>
                  <Icon name="arrowUp" size={14} />
                </button>
                <button type="button" className="export__icon-btn kinds__down" disabled={i === fields.length - 1} title={t('kinds.down')} aria-label={t('kinds.down')} onClick={() => move(i, 1)}>
                  <Icon name="arrowUp" size={14} />
                </button>
                <button
                  type="button"
                  className="export__icon-btn"
                  title={used(f.id) > 0 ? t('kinds.hideUsed', { n: used(f.id) }) : t('kinds.remove')}
                  aria-label={t('kinds.remove')}
                  onClick={() => change({ fields: fields.filter((x) => x.id !== f.id) })}
                >
                  <Icon name="x" size={14} />
                </button>
              </div>
            ))}
            <div className="kinds__add">
              <button
                type="button"
                className="settings__minor-btn"
                onClick={() => {
                  const id = crypto.randomUUID()
                  setAdded(id)
                  change({ fields: [...fields, { id, label: t('kinds.newField') }] })
                }}
              >
                {t('kinds.add')}
              </button>
              {missing.map((id) => (
                <button key={id} type="button" className="settings__minor-btn" onClick={() => change({ fields: [...fields, { id }] })}>
                  + {fieldLabel(t, { id })}
                </button>
              ))}
            </div>
          </div>
          <p className="export__caption">{t('kinds.keepHint')}</p>
        </section>
      </div>
    </Dialog>
  )
}
