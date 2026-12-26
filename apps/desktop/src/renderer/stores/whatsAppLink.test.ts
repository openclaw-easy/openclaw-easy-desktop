import { afterEach, describe, expect, it } from 'vitest'
import { applyMergePatch } from '../../shared/channelAccess'
import { attachGateway } from './gatewayStore'
import { linkWhatsApp } from './whatsAppLink'

type Reply = Record<string, unknown> | Error
const BUSY = new Error('OpenClaw setup is already in progress; try again when it finishes.')
const NOT_LOADED = new Error('web login provider is not available')
const qr = (n: number) => ({ qrDataUrl: `data:image/png;base64,${n}` })

let detach: (() => void) | undefined
afterEach(() => detach?.())

/** A Gateway that answers the login calls in the given order. */
function gateway(starts: Reply[], waits: Reply[] = []) {
  const state = { config: { channels: {} } as any, calls: [] as Array<[string, any]> }
  detach = attachGateway(async (method, params: any) => {
    state.calls.push([method, params])
    if (method === 'config.get') return { hash: 'h', sourceConfig: state.config }
    if (method === 'config.patch') state.config = applyMergePatch(state.config, JSON.parse(params.raw))
    const queue = method === 'web.login.start' ? starts : method === 'web.login.wait' ? waits : null
    const reply = queue ? queue.shift() : {}
    if (!reply) throw new Error(`unexpected ${method}`)
    if (reply instanceof Error) throw reply
    return reply
  })
  return state
}

const link = (use: 'own' | 'separate' = 'separate', signal = new AbortController().signal) => {
  const codes: string[] = []
  const done = linkWhatsApp(use, { signal, onQr: (code) => codes.push(code), pause: async () => {} })
  return { codes, done }
}

describe('linkWhatsApp', () => {
  it('saves who may use the number before any code is shown', async () => {
    const state = gateway([qr(1)], [{ connected: true }])
    await expect(link('own').done).resolves.toBe('linked')
    expect(state.config.channels.whatsapp).toMatchObject({ enabled: true, selfChatMode: true, dmPolicy: 'allowlist' })
    const methods = state.calls.map(([method]) => method)
    expect(methods.indexOf('config.patch')).toBeLessThan(methods.indexOf('web.login.start'))
  })

  it('waits while the assistant is still loading WhatsApp', async () => {
    gateway([BUSY, NOT_LOADED, qr(1)], [{ connected: true }])
    const { codes, done } = link()
    await expect(done).resolves.toBe('linked')
    expect(codes).toEqual([qr(1).qrDataUrl])
  })

  it('shows each new code WhatsApp issues and keeps waiting', async () => {
    const state = gateway(
      [{ ...qr(1), sessionKey: 's' }],
      [{ connected: false, code: 'wait-timeout' }, { connected: false, ...qr(2) }, { connected: true }],
    )
    const { codes, done } = link()
    await expect(done).resolves.toBe('linked')
    expect(codes).toEqual([qr(1).qrDataUrl, qr(2).qrDataUrl])
    const waits = state.calls.filter(([method]) => method === 'web.login.wait').map(([, params]) => params)
    expect(waits.map((params) => params.currentQrDataUrl)).toEqual([qr(1).qrDataUrl, qr(1).qrDataUrl, qr(2).qrDataUrl])
    expect(waits[0]).toMatchObject({ channel: 'whatsapp', sessionKey: 's' })
  })

  it('reports a code nobody scanned in time', async () => {
    gateway([qr(1)], [{ connected: false, code: 'qr-expired' }])
    await expect(link().done).resolves.toBe('expired')
  })

  it('needs no code when the number is still linked', async () => {
    gateway([{ connected: true }])
    const { codes, done } = link()
    await expect(done).resolves.toBe('linked')
    expect(codes).toEqual([])
  })

  it('fails with the reason instead of waiting forever', async () => {
    gateway([{ message: 'Failed to get QR' }])
    await expect(link().done).rejects.toThrow('Failed to get QR')
    detach?.()
    gateway([qr(1)], [{ connected: false, message: 'WhatsApp login failed: 515' }])
    await expect(link().done).rejects.toThrow('WhatsApp login failed: 515')
    detach?.()
    gateway(Array.from({ length: 200 }, () => NOT_LOADED))
    await expect(link().done).rejects.toThrow('web login provider is not available')
  })

  it('stops when the owner closes the window', async () => {
    const closed = new AbortController()
    const state = gateway([qr(1)], [{ connected: false, code: 'wait-timeout' }])
    const done = linkWhatsApp('separate', { signal: closed.signal, onQr: () => closed.abort(), pause: async () => {} })
    await expect(done).resolves.toBe('cancelled')
    expect(state.calls.filter(([method]) => method === 'web.login.wait').length).toBeLessThanOrEqual(1)
  })
})
