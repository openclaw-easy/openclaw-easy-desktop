import { whatsAppSetupPatch, type WhatsAppUse } from '../../shared/channelAccess'
import { errorMessage } from '../gateway/gateway-client'
import { callGateway, patchGatewayConfig } from './gatewayStore'

/** Below the 30 s limit the app's Gateway connection sets for one answer. */
const CALL_MS = 25_000
const RETRY_MS = 1_500
const MAX_RETRIES = 40

/** The Gateway is still loading WhatsApp after the settings were saved, or is restarting. */
const NOT_READY = /already in progress|not available|changed during login|not running|not connected|disconnected/i

export interface LinkOptions {
  signal: AbortSignal
  /** Called with each new QR code, as an image address. */
  onQr: (dataUrl: string) => void
  pause?: (ms: number) => Promise<void>
}

/**
 * Save who the assistant answers on this WhatsApp number, then link it by QR
 * code. Rejects with the reason when the login fails.
 */
export async function linkWhatsApp(
  use: WhatsAppUse,
  { signal, onQr, pause = (ms) => new Promise((done) => setTimeout(done, ms)) }: LinkOptions,
): Promise<'linked' | 'expired' | 'cancelled'> {
  const call = async (method: string, params: Record<string, unknown>): Promise<any> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await callGateway(method, { channel: 'whatsapp', timeoutMs: CALL_MS, ...params })
      } catch (error) {
        if (signal.aborted) return {}
        if (attempt >= MAX_RETRIES || !NOT_READY.test(errorMessage(error))) throw error
        await pause(RETRY_MS)
      }
    }
  }

  await patchGatewayConfig((config) => whatsAppSetupPatch(config, use))
  let result = await call('web.login.start', {})
  const sessionKey = result.sessionKey
  let shown: string | undefined
  while (!signal.aborted) {
    if (result.connected) return 'linked'
    if (result.code === 'qr-expired') return 'expired'
    if (result.qrDataUrl) {
      shown = result.qrDataUrl as string
      onQr(shown)
    } else if (result.code !== 'wait-timeout' || !shown) {
      throw new Error(result.message || 'WhatsApp did not send a code')
    }
    result = await call('web.login.wait', { currentQrDataUrl: shown, ...(sessionKey ? { sessionKey } : {}) })
  }
  return 'cancelled'
}
