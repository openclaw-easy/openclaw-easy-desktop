import { patchGatewayConfig, type GatewayRequest } from '../stores/gatewayStore'
import { installOfficialPlugin, setPluginEnabled } from './plugins'

export type WebSearch =
  | { state: 'works'; name: string }
  | { state: 'model' }
  | { state: 'missing' }
  | { state: 'problem'; name: string; reason: string }
  | { state: 'unknown' }

export async function loadWebSearch(request: GatewayRequest): Promise<WebSearch> {
  const { route, model } = await request('webSearch.status', {})
  if (route.kind === 'native') return { state: 'model' }
  if (route.kind === 'managed') {
    return route.reason ? { state: 'problem', name: route.label, reason: route.reason } : { state: 'works', name: route.label }
  }
  return { state: route.kind === 'unavailable' && model.runtime !== 'unknown' ? 'missing' : 'unknown' }
}

/** The one search service that needs no account. */
export async function setUpDuckDuckGo(request: GatewayRequest): Promise<void> {
  const { providers } = await request('webSearch.status', {})
  const current = providers.find((provider: any) => provider.id === 'duckduckgo')
  if (!current?.installed) await installOfficialPlugin(request, 'duckduckgo')
  else if (!current.available) await setPluginEnabled(request, 'duckduckgo', true)
  await patchGatewayConfig(() => ({ tools: { web: { search: { provider: 'duckduckgo' } } } }), request)
}
