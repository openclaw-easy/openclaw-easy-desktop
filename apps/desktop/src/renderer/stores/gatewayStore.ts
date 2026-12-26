import { create } from 'zustand'
import { applyMergePatch, removedArrayPaths } from '../../shared/channelAccess'
import { errorMessage } from '../gateway/gateway-client'
import i18n from '../i18n'

/** Gateway RPC over the app's one connection. */
export type GatewayRequest = (
  method: string,
  params: Record<string, unknown>,
  /** How long to wait for the answer. The default suits everything but installs and sign-ins. */
  options?: { timeoutMs?: number },
) => Promise<any>

/** The live connection to the assistant's Gateway, or null while there is none. */
export const useGatewayStore = create<{ request: GatewayRequest | null }>(() => ({ request: null }))

export function attachGateway(request: GatewayRequest): () => void {
  useGatewayStore.setState({ request })
  return () => {
    if (useGatewayStore.getState().request === request) useGatewayStore.setState({ request: null })
  }
}

export function callGateway(method: string, params: Record<string, unknown> = {}, options?: { timeoutMs?: number }): Promise<any> {
  const { request } = useGatewayStore.getState()
  return request ? request(method, params, options) : Promise.reject(new Error(i18n.t('gateway.notRunning')))
}

/**
 * Change the assistant's config through the Gateway, which checks the result
 * before saving and applies it without a restart where it can. `build` gets the
 * current config and returns a JSON merge patch.
 */
export async function patchGatewayConfig(
  build: (config: any) => Record<string, unknown>,
  request: GatewayRequest = callGateway,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const snapshot = await request('config.get', {})
    const config = snapshot?.sourceConfig ?? {}
    const patch = build(config)
    if (Object.keys(patch).length === 0) return
    const next = applyMergePatch(config, patch) as Record<string, unknown>
    const replacePaths = Object.keys(patch).flatMap((key) => removedArrayPaths(config[key], next[key], key))
    try {
      await request('config.patch', {
        raw: JSON.stringify(patch),
        baseHash: snapshot?.hash,
        ...(replacePaths.length > 0 ? { replacePaths } : {}),
        response: 'summary',
      })
      return
    } catch (error) {
      if (attempt > 0 || !/re-run config\.get/.test(errorMessage(error))) throw error
    }
  }
}
