import { patchGatewayConfig, type GatewayRequest } from '../stores/gatewayStore'

export interface AssistantBrowser {
  enabled: boolean
  /** The installed browser it uses, for example "chrome". */
  detected?: string
}

const SLOW = { timeoutMs: 90_000 }

const browser = (request: GatewayRequest, method: string, path: string, rest: object = {}) =>
  request('browser.request', { method, path, ...rest }, SLOW)

export async function loadBrowser(request: GatewayRequest): Promise<AssistantBrowser> {
  const { config } = await request('config.get', {})
  if (config.browser?.enabled === false) return { enabled: false }
  const { detectedBrowser } = await browser(request, 'GET', '/')
  return { enabled: true, detected: detectedBrowser ?? undefined }
}

export async function setBrowserEnabled(request: GatewayRequest, enabled: boolean): Promise<void> {
  await patchGatewayConfig(() => ({ browser: { enabled } }), request)
}

/** The assistant's browser normally runs without a window. */
export async function openBrowserToSignIn(request: GatewayRequest): Promise<void> {
  const { running, headless } = await browser(request, 'GET', '/')
  if (running && !headless) {
    await browser(request, 'POST', '/tabs/open', { body: { url: 'about:blank' } })
    return
  }
  if (running) await browser(request, 'POST', '/stop')
  await browser(request, 'POST', '/start', { query: { headless: false } })
}
