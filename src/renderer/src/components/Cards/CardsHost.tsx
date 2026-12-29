import { useEffect, useRef } from 'react'
import { type CardKind, findCardByName } from '@shared/card-types'
import { settleCards, useAssistant, useCardsOf, useProject } from '@renderer/store'
import { ipcErrorText } from '@renderer/lib/ipc-error'
import { useT } from '@renderer/lib/i18n'
import { CardsWindow } from './CardsWindow'
import { CollectDialog } from './CollectDialog'
import { Dialog } from './Dialog'
import { KindsDialog } from './KindsDialog'
import { openCardsDialog, useCardsDialog } from './cards-ui'
import { dropRun } from './collect-store'
import { findOrPlace } from './places'
import { useWork } from './use-work'

const close = (): void => openCardsDialog(null)

/** Loads the cards of the project and shows the dialogs about them. */
export function CardsHost(): JSX.Element | null {
  const t = useT()
  const { projectPath, manifest, restoreCount, openCanvas } = useProject()
  useCardsOf(projectPath, restoreCount)
  const dialog = useCardsDialog()
  const work = useWork()

  const unchecked = work.all.ready && !work.all.homesChecked
  useEffect(() => {
    if (!unchecked || !projectPath || !manifest) return
    // Tried again when the project is opened next time.
    settleCards(projectPath, manifest.tree).catch(() => undefined)
    // Not on every change of the tree: once for a project.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unchecked, projectPath])

  // Dialogs and results are of the project they were opened in.
  useEffect(() => {
    return () => {
      dropRun()
      close()
    }
  }, [projectPath, restoreCount])

  // The assistant was turned off: a reading under way ends.
  const assistant = useAssistant()
  useEffect(() => {
    if (!assistant) dropRun()
  }, [assistant])

  // "Create a card" and "Show on the canvas" of the text's context menu.
  const act = useRef<(kind: 'create' | 'show', name: string) => void>(() => undefined)
  act.current = (kind, name) => {
    if (!projectPath || !manifest) return
    if (!work.all.ready) {
      // The window says why there are none.
      if (work.all.error !== null) openCardsDialog({ type: 'card', id: null })
      return
    }
    const card = findCardByName(work.cards, name)
    if (card && kind === 'show') {
      void findOrPlace(projectPath, manifest.tree, { type: 'card', cardId: card.id }, work.id)
        .then((at) => (at ? openCanvas(at.canvasId, at.itemId) : openCardsDialog({ type: 'card', id: card.id })))
        .catch(() => openCardsDialog({ type: 'card', id: card.id }))
    } else if (card) openCardsDialog({ type: 'card', id: card.id })
    else openCardsDialog({ type: 'new', kind: 'character' as CardKind, name, workId: work.id })
  }
  useEffect(() => window.api.editor.onCardAction((kind, name) => act.current(kind, name)), [])

  if (!dialog || !projectPath || (dialog.type === 'collect' && !assistant)) return null
  if (work.all.error !== null) {
    return (
      <Dialog
        title={t('canvas.cards')}
        onClose={close}
        footer={
          <>
            <div className="export__status" />
            <button type="button" className="btn btn--primary" onClick={close}>
              {t('common.close')}
            </button>
          </>
        }
      >
        <div className="export__col export__col--main">
          <p className="assist__error">{t('cards.loadError', { error: ipcErrorText(work.all.error) })}</p>
        </div>
      </Dialog>
    )
  }
  if (!work.all.ready) return null
  switch (dialog.type) {
    case 'card':
    case 'new':
      return <CardsWindow dialog={dialog} onClose={close} />
    case 'kinds':
      return <KindsDialog onClose={close} />
    case 'collect':
      return <CollectDialog initial={dialog.task} canvasId={dialog.canvasId} onClose={close} />
  }
}
