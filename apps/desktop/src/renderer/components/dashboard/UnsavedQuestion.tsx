import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { askBeforeLosing, useUnsavedStore } from '../../stores/unsavedStore'
import { ConfirmDialog } from '../ui/dialog'

export function UnsavedQuestion() {
  const { t } = useTranslation()
  const { unsaved, leave, discard, stay } = useUnsavedStore()

  useEffect(() => void window.electronAPI.setUnsavedText(unsaved), [unsaved])
  useEffect(
    () => window.electronAPI.onAskBeforeClosing(() => askBeforeLosing(() => void window.electronAPI.closeAnyway())),
    [],
  )

  return (
    <ConfirmDialog
      open={leave !== null}
      title={t('workspace.discardTitle')}
      text={t('workspace.discardText')}
      confirm={t('workspace.discard')}
      onConfirm={discard}
      onClose={stay}
    />
  )
}
