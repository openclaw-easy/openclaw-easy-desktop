import type { ConfigManager } from './managers/config-manager'
import { TOOL_SWITCHES, allowAllTools, setToolSwitch, type ToolSwitch } from '../shared/toolSettings'

type Result = { success: boolean; error?: string }

/**
 * Tool switches in openclaw.json. A running Gateway applies them without a
 * restart. The command permission is not here: it also lives in the Gateway's
 * own database, so the Tools page changes it through the Gateway.
 */
export class ToolsManager {
  constructor(private configManager: Pick<ConfigManager, 'mutateConfig'>) {}

  async setSwitch(name: ToolSwitch, enabled: boolean): Promise<Result> {
    if (!TOOL_SWITCHES.includes(name) || typeof enabled !== 'boolean') {
      return { success: false, error: 'Unknown tool setting' }
    }
    return this.save((config) => setToolSwitch(config, name, enabled))
  }

  async allowAllTools(): Promise<Result> {
    return this.save(allowAllTools)
  }

  private async save(change: (config: any) => void): Promise<Result> {
    try {
      await this.configManager.mutateConfig(change)
      return { success: true }
    } catch (error: any) {
      console.error('[ToolsManager] Could not save tool settings:', error)
      return { success: false, error: error.message }
    }
  }
}
