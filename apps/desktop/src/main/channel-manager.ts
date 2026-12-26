import { BrowserWindow } from 'electron'
import * as path from 'path'
import type { ConfigManager } from './managers/config-manager'
import type { OpenClawCommandExecutor } from './managers/openclaw-command-executor'
import { agentModel, ensureAgent } from './managers/agent-roster'
import { getPrimaryModel, setFallbackModels, setPrimaryModel } from '../shared/modelRef'
import { localEntry } from './managers/provider-entries'
import { WeChatConnector } from './managers/wechat-connector'
import { WECHAT_ID } from '../shared/chatApps'

export class ChannelManager {
  private mainWindow: BrowserWindow | null = null
  readonly wechat: WeChatConnector

  constructor(
    configPath: string,
    private configManager: ConfigManager,
    cli: Pick<OpenClawCommandExecutor, 'executeCommand' | 'openTerminal'>,
  ) {
    this.wechat = new WeChatConnector({
      configManager: this.configManager,
      run: async (args, timeoutMs = 30_000) => (await cli.executeCommand(args, timeoutMs)) ?? '',
      openTerminal: (args) => cli.openTerminal(args),
      stateDir: path.join(path.dirname(configPath), WECHAT_ID),
      notify: (event) => {
        if (this.mainWindow && !this.mainWindow.isDestroyed()) {
          this.mainWindow.webContents.send('wechat:login', event)
        }
      },
      log: (message) => this.addLog(message),
    })
  }

  setMainWindow(window: BrowserWindow | null) {
    this.mainWindow = window
  }

  private addLog(message: string) {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      const timestamp = new Date().toISOString()
      this.mainWindow.webContents.send('openclaw:log-update', {
        timestamp,
        message,
        fullEntry: `[${timestamp}] ${message}`
      })
    }
  }

  /**
   * Saves the model and backup models of one agent. They become the default
   * for the others only when `main` is edited or no default exists yet.
   */
  private async updateAgentConfigEntry(
    agentId: string,
    { model, fallbacks }: { model?: string; fallbacks?: string[] },
  ): Promise<void> {
    await this.configManager.mutateConfig((config) => {
      const agent = ensureAgent(config, agentId)
      const defaults = (config.agents.defaults ??= {})
      const targets = agentId === 'main' || !getPrimaryModel(defaults) ? [agent, defaults] : [agent]
      for (const target of targets) {
        if (model) setPrimaryModel(target, model)
        // Empty means the usual model, which comes with its own backups.
        else if (model === '' && target === agent) delete agent.model
        if (fallbacks && (fallbacks.length > 0 || model !== '')) setFallbackModels(target, fallbacks)
      }

      if ([model, ...(fallbacks ?? [])].some((ref) => ref?.startsWith('ollama/'))) {
        const providers = ((config.models ??= {}).providers ??= {})
        providers.ollama = localEntry(providers.ollama)
      }

      // The Gateway rejects these, which older versions of this app wrote.
      delete agent.description
      delete agent.systemPrompt
    })
  }

  async updateAgent(agentId: string, config: any): Promise<{ success: boolean; error?: string; prevModel?: string }> {
    try {
      this.addLog(`🔧 Updating agent: ${agentId}`)

      // Read previous model for return value
      const openclawConfig = await this.configManager.loadConfig()
      const prevModel = agentModel(openclawConfig, agentId).primary

      // Write per-agent config using the shared helper
      await this.updateAgentConfigEntry(agentId, config)

      this.addLog(`✅ Agent ${agentId} updated successfully`)
      return { success: true, prevModel }
    } catch (error: any) {
      console.error('[ChannelManager] Failed to update agent:', error)
      this.addLog(`❌ Failed to update agent: ${error.message}`)
      return { success: false, error: error.message }
    }
  }

  destroy() {
    this.wechat.cancel()
  }
}