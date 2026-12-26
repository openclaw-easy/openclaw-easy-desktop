import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { chatAppName } from '../../lib/chatAppName'
import { disconnectChannel } from '../../stores/channelConnection'
import { useGatewayRequest } from '../../gateway/app-gateway'
import { ConfirmDialog } from '../ui/dialog'
import { Notice } from '../ui/notice'

interface DisconnectDialogProps {
  channelId: string
  onClose: () => void
  onDisconnected?: () => void
}

/** Asks before a chat app is turned off, and stays open with the reason when that fails. */
export function DisconnectDialog({ channelId, onClose, onDisconnected }: DisconnectDialogProps) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const reachable = useGatewayRequest() !== null
  const channel = chatAppName(t, channelId)
  const needsAssistant = channelId === 'whatsapp' && !reachable && !busy

  const disconnect = async () => {
    setBusy(true)
    setError(null)
    try {
      await disconnectChannel(channelId)
      onClose()
      onDisconnected?.()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
      setBusy(false)
    }
  }

  return (
    <ConfirmDialog
      open
      title={t('channels.disconnectConfirmTitle', { channel })}
      text={t(needsAssistant ? 'channels.disconnectNeedsAssistant' : 'channels.disconnectConfirmBody', { channel })}
      confirm={t('channels.disconnect')}
      busy={busy}
      disabled={needsAssistant}
      onConfirm={() => void disconnect()}
      onClose={onClose}
    >
      {error && <Notice tone="bad" title={t('channels.disconnectFailed', { channel })}>{error}</Notice>}
    </ConfirmDialog>
  )
}
