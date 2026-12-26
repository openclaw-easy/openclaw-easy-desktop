import { buildConfigPatch, type AccessChange } from '../../shared/channelAccess'
import { patchGatewayConfig, useGatewayStore } from './gatewayStore'

/** Change who can use a chat app's bot; works whether or not the assistant is running. */
export async function saveChannelAccess(channelId: string, change: AccessChange): Promise<void> {
  if (useGatewayStore.getState().request) {
    await patchGatewayConfig((config) => buildConfigPatch(channelId, config, change))
    return
  }
  const result = await window.electronAPI?.setChannelAccess?.(channelId, change)
  if (!result?.success) throw new Error(result?.error || 'Failed to save access settings')
}
