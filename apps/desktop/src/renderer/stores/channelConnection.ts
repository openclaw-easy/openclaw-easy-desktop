import { expectChannelChange } from './channelStatusStore'
import { callGateway, patchGatewayConfig } from './gatewayStore'

/** Turn a chat app off. Rejects with the reason when it stays connected. */
export async function disconnectChannel(channelId: string): Promise<void> {
  if (channelId === 'whatsapp') {
    // Only the assistant can take itself off the phone's list of linked devices.
    await callGateway('channels.logout', { channel: channelId })
    await patchGatewayConfig(() => ({ channels: { whatsapp: { enabled: false } } }))
  } else {
    const result = await window.electronAPI.disconnectChannel(channelId)
    if (!result.success) throw new Error(result.error || 'Failed to disconnect')
  }
  expectChannelChange()
}

/** Stop and start a chat app's bot, so that it signs in again. Rejects with the reason. */
export async function restartChannel(channelId: string): Promise<void> {
  await callGateway('channels.stop', { channel: channelId })
  await callGateway('channels.start', { channel: channelId })
  expectChannelChange()
}
