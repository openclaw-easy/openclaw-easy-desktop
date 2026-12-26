import type { ConfigManager } from './config-manager'
import {
  DM_POLICIES,
  GROUP_SCOPES,
  applyMergePatch,
  buildConfigPatch,
  isEntry,
  readChannelAccess,
  type AccessChange,
  type ChannelAccess,
} from '../../shared/channelAccess'

/** Narrow seam so tests can inject a fake without Electron. */
type ConfigStore = Pick<ConfigManager, 'loadConfig' | 'mutateConfig'>

/** Config keys under `channels` that are not messaging channels. */
const NON_CHANNEL_KEYS = new Set(['defaults'])

/**
 * Channel access settings in the config file. While the assistant runs, the
 * renderer saves through the gateway instead (stores/gatewayStore.ts).
 */
export class AccessControlManager {
  constructor(private configManager: ConfigStore) {}

  async getChannelAccess(): Promise<{ success: boolean; channels?: ChannelAccess[]; error?: string }> {
    try {
      const config = await this.configManager.loadConfig()
      const entries = isEntry(config?.channels) ? config.channels : {}
      const channels = Object.entries(entries)
        .filter(([id, entry]) => !NON_CHANNEL_KEYS.has(id) && isEntry(entry))
        .map(([id, entry]) => readChannelAccess(id, entry, config.commands?.ownerAllowFrom))
      return { success: true, channels }
    } catch (error: any) {
      console.error('[AccessControl] Failed to read channel access:', error)
      return { success: false, error: error.message || 'Failed to read channel access' }
    }
  }

  async setChannelAccess(channelId: string, change: AccessChange): Promise<{ success: boolean; error?: string }> {
    const { dmPolicy, allowFrom, groups, owners } = change ?? {}
    const valid =
      (dmPolicy === undefined || DM_POLICIES.includes(dmPolicy)) &&
      (allowFrom === undefined || Array.isArray(allowFrom)) &&
      (owners === undefined || Array.isArray(owners)) &&
      (!groups || (GROUP_SCOPES.includes(groups.scope) && Array.isArray(groups.rooms)))
    if (!valid) return { success: false, error: 'Invalid access-control values' }
    try {
      let known = false
      await this.configManager.mutateConfig((config: any) => {
        if (!isEntry(config?.channels?.[channelId])) return false
        known = true
        const patch = buildConfigPatch(channelId, config, change)
        for (const key of Object.keys(patch)) config[key] = applyMergePatch(config[key], patch[key])
        return Object.keys(patch).length > 0
      })
      if (!known) return { success: false, error: `Channel "${channelId}" is not configured` }
      console.log(`[AccessControl] Updated access for ${channelId}`)
      return { success: true }
    } catch (error: any) {
      console.error(`[AccessControl] Failed to update ${channelId}:`, error)
      return { success: false, error: error.message || 'Failed to update access' }
    }
  }
}
