import type { GatewayRequest } from '../stores/gatewayStore'
import {
  clearOldApprovals,
  commandModePatch,
  readCommandPermission,
  type CommandMode,
  type CommandPermission,
} from '../../shared/commandPermission'

export async function loadCommandPermission(request: GatewayRequest): Promise<CommandPermission> {
  const [config, approvals] = await Promise.all([request('config.get', {}), request('exec.approvals.get', {})])
  return readCommandPermission(config?.config, approvals?.file)
}

/**
 * Settings first, saved approvals second: the stricter one wins, so stopping
 * halfway can never allow more than before.
 */
export async function saveCommandMode(request: GatewayRequest, mode: CommandMode): Promise<void> {
  const { hash, config } = await request('config.get', {})
  await request('config.patch', { raw: JSON.stringify(commandModePatch(config, mode)), baseHash: hash })

  const approvals = await request('exec.approvals.get', {})
  const file = clearOldApprovals(approvals?.file)
  if (file) await request('exec.approvals.set', { file, baseHash: approvals.hash })
}
