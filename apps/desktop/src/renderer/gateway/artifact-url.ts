import type { GatewayClient } from './gateway-client'

/** Address of something the assistant made. It works for a few minutes and needs no token. */
export async function artifactUrl(gateway: GatewayClient, sessionKey: string, artifactId: string): Promise<string> {
  const { artifact, encoding, data, url } = await gateway.request('artifacts.download', { sessionKey, artifactId })
  if (encoding === 'base64' && data) return `data:${artifact?.mimeType ?? 'application/octet-stream'};base64,${data}`
  if (url) return new URL(url, gateway.httpOrigin).href
  throw new Error('The file is not available')
}
