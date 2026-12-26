import { errorMessage } from '../gateway/gateway-client'
import type { GatewayRequest } from '../stores/gatewayStore'

interface AgentModels {
  model: string
  fallbacks: string[]
}

/** The assistant finishes what an agent is doing before it deletes the agent and its files. */
const SLOW = { timeoutMs: 2 * 60_000 }

/** The chat page always talks to "main", and the assistant refuses to delete its last agent. */
export function canDeleteAgent(agent: { id: string }, agents: readonly { id: string }[]): boolean {
  return agent.id !== 'main' && agents.length > 1
}

/** The Gateway stores one model per new agent; backup models and local ones need our own settings. */
export async function createAgent(
  request: GatewayRequest,
  name: string,
  models: AgentModels,
): Promise<{ agentId: string; success: boolean; error?: string }> {
  const { agentId } = await request('agents.create', { name: name.trim() }, SLOW)
  // The agent exists from here on, so its ID comes back even when the models could not be saved.
  const saved = await window.electronAPI.updateAgent(agentId, models)
    .catch((error: unknown) => ({ success: false, error: errorMessage(error) }))
  return { agentId, ...saved }
}

export async function deleteAgent(request: GatewayRequest, agentId: string): Promise<void> {
  await request('agents.delete', { agentId }, SLOW)
}
