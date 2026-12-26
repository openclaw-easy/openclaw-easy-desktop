import { isDeepStrictEqual } from 'node:util'
import type { ConfigManager } from './config-manager'
import { runningAgents } from './agent-roster'
import { bindingScope, type AgentBinding, type AgentBindingResult } from '../../shared/agentRouting'

/** Reads and changes the rules that decide which agent answers which messages. */
export class AgentBindingManager {
  constructor(private readonly configManager: Pick<ConfigManager, 'loadConfig' | 'mutateConfig'>) {}

  async listAgentBindings(): Promise<{ success: boolean; bindings: AgentBinding[]; error?: string }> {
    try {
      return { success: true, bindings: readBindings(await this.configManager.loadConfig()) }
    } catch (error: any) {
      return { success: false, bindings: [], error: error?.message }
    }
  }

  addAgentBinding(binding: AgentBinding): Promise<AgentBindingResult> {
    return this.change((config) => {
      if (!runningAgents(config).some(({ id }) => id === binding.agentId)) throw new Error(`There is no agent "${binding.agentId}".`)
      const bindings = readBindings(config)
      const same = bindings.find((other) => other.type !== 'acp' && bindingScope(other) === bindingScope(binding))
      if (same) return same.agentId === binding.agentId ? false : { conflictWith: same.agentId }
      config.bindings = [...bindings, binding]
      return true
    })
  }

  /** Remove exactly this rule, as `listAgentBindings` returned it. */
  removeAgentBinding(binding: AgentBinding): Promise<AgentBindingResult> {
    return this.change((config) => {
      const bindings = readBindings(config)
      config.bindings = bindings.filter((other) => !isDeepStrictEqual(other, binding))
      return config.bindings.length < bindings.length
    })
  }

  private async change(apply: (config: any) => boolean | { conflictWith: string }): Promise<AgentBindingResult> {
    try {
      let conflict: { conflictWith: string } | undefined
      await this.configManager.mutateConfig((config: any) => {
        const result = apply(config)
        if (typeof result === 'boolean') return result
        conflict = result
        return false
      })
      return conflict ? { success: false, ...conflict } : { success: true }
    } catch (error: any) {
      console.error('[AgentBindingManager] Could not change the routing rules:', error)
      return { success: false, error: error?.message }
    }
  }
}

function readBindings(config: any): AgentBinding[] {
  return Array.isArray(config?.bindings) ? config.bindings : []
}
