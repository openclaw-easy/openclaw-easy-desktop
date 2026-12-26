import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeGateway, FakeRpcError, until } from '../../test-utils/fake-gateway'
import { GatewayClient, GatewayError } from './gateway-client'

let gateway: FakeGateway
let client: GatewayClient
const signed: any[] = []

function createClient(overrides: Partial<ConstructorParameters<typeof GatewayClient>[0]> = {}): GatewayClient {
  return new GatewayClient({
    url: async () => gateway.url,
    token: async () => 'secret-token-value',
    signDevice: async (params) => {
      signed.push(params)
      return { id: 'device', publicKey: 'key', signature: 'sig', signedAt: params.signedAt, nonce: params.nonce }
    },
    appVersion: async () => '2026.12.21',
    platform: 'MacIntel',
    locale: 'en-US',
    userAgent: 'test',
    retryDelayMs: () => 10,
    ...overrides,
  })
}

const status = () => client.state.getState().status

beforeEach(async () => {
  signed.length = 0
  gateway = await FakeGateway.start()
  client = createClient()
})

afterEach(async () => {
  client.stop()
  await gateway.stop()
  vi.restoreAllMocks()
})

describe('connecting', () => {
  it('introduces itself with protocol 4, the app version and the challenge time', async () => {
    client.start()
    await until(() => status() === 'ready')
    const [connect] = gateway.calls('connect')
    expect(connect).toMatchObject({
      minProtocol: 4,
      maxProtocol: 4,
      client: { id: 'webchat', mode: 'webchat', version: '2026.12.21', platform: 'MacIntel' },
      role: 'operator',
      device: { signedAt: gateway.challengeTs, nonce: 'nonce-1' },
    })
    expect(signed[0]!.signedAt).toBe(gateway.challengeTs)
    expect(client.state.getState().hello?.policy.attachments?.maxImageBytes).toBe(6 * 1024 * 1024)
  })

  it('never writes the token or message text to the console', async () => {
    const written: unknown[] = []
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args) => void written.push(...args))
    }
    gateway.on('chat.send', () => {
      throw new FakeRpcError({ code: 'UNAVAILABLE', message: 'private words' })
    })
    client.start()
    await until(() => status() === 'ready')
    gateway.event('chat', { runId: 'r', sessionKey: 's', seq: 1, state: 'delta', deltaText: 'private words' })
    await client.request('chat.send', {}).catch(() => undefined)
    client.stop()
    const output = JSON.stringify(written)
    expect(output).not.toContain('private words')
    expect(output).not.toContain('secret-tok')
  })

  it('opens one socket when started twice', async () => {
    client.start()
    client.start()
    await until(() => status() === 'ready')
    expect(gateway.calls('connect')).toHaveLength(1)
  })

  it('waits as long as a starting Gateway asks and says it is starting', async () => {
    const attempts: number[] = []
    gateway.on('connect', () => {
      if (attempts.push(Date.now()) > 1) return
      throw new FakeRpcError({
        code: 'UNAVAILABLE',
        message: 'gateway starting; retry shortly',
        details: { reason: 'startup-sidecars' },
        retryable: true,
        retryAfterMs: 60,
      })
    })
    client.start()
    await until(() => status() === 'starting')
    await until(() => status() === 'ready')
    expect(attempts[1]! - attempts[0]!).toBeGreaterThanOrEqual(55)
  })
})

describe('requests', () => {
  it('keeps the error code, reason and retry hint', async () => {
    gateway.on('chat.send', () => {
      throw new FakeRpcError({ code: 'UNAVAILABLE', message: 'busy', details: { reason: 'chat-input-failed' }, retryable: true })
    })
    client.start()
    await until(() => status() === 'ready')
    const error = await client.request('chat.send', {}).catch((reason) => reason)
    expect(error).toBeInstanceOf(GatewayError)
    expect(error).toMatchObject({ code: 'UNAVAILABLE', message: 'busy', reason: 'chat-input-failed', retryable: true })
  })

  it('waits 30 seconds for an answer, or as long as the caller asks', async () => {
    gateway.on('plugins.install', () => new Promise(() => {}))
    client.start()
    await until(() => status() === 'ready')
    vi.useFakeTimers()
    try {
      const failed: string[] = []
      const wait = (name: string, options?: { timeoutMs: number }) =>
        void client.request('plugins.install', {}, options).catch((error) => failed.push(`${name} ${error.code}`))
      wait('normal')
      wait('long', { timeoutMs: 300_000 })
      await vi.advanceTimersByTimeAsync(30_000)
      expect(failed).toEqual(['normal TIMEOUT'])
      await vi.advanceTimersByTimeAsync(270_000)
      expect(failed).toEqual(['normal TIMEOUT', 'long TIMEOUT'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('fails at once when there is no connection', async () => {
    await expect(client.request('chat.send', {})).rejects.toMatchObject({ code: 'DISCONNECTED' })
  })

  it('fails waiting requests when the connection drops', async () => {
    gateway.on('chat.history', () => new Promise(() => undefined))
    client.start()
    await until(() => status() === 'ready')
    const waiting = client.request('chat.history', {})
    await until(() => gateway.calls('chat.history').length === 1)
    gateway.dropConnections()
    await expect(waiting).rejects.toMatchObject({ code: 'DISCONNECTED' })
  })
})

describe('reconnecting', () => {
  it('comes back by itself after the Gateway was away', async () => {
    client.start()
    await until(() => status() === 'ready')
    await gateway.stop()
    await until(() => status() === 'offline')
    await gateway.listen()
    await until(() => status() === 'ready')
  })

  it('tells a planned restart apart from a stop', async () => {
    client = createClient({ retryDelayMs: () => 200 })
    client.start()
    await until(() => status() === 'ready')
    gateway.event('shutdown', { reason: 'config changed', restartExpectedMs: 1500 })
    gateway.dropConnections(1012)
    await until(() => status() === 'restarting')
    await until(() => status() === 'ready')

    gateway.event('shutdown', { reason: 'stopped' })
    gateway.dropConnections(1012)
    await until(() => status() === 'offline')
  })

  it('drops a connection that went silent', async () => {
    gateway.policy = { ...gateway.policy, tickIntervalMs: 20 }
    client.start()
    await until(() => status() === 'ready')
    await until(() => gateway.calls('connect').length > 1)
  })

  it('stays connected while ticks arrive', async () => {
    gateway.policy = { ...gateway.policy, tickIntervalMs: 200 }
    client.start()
    await until(() => status() === 'ready')
    for (let i = 0; i < 40; i++) {
      gateway.event('tick', { ts: Date.now() })
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(gateway.calls('connect')).toHaveLength(1)
  })

  it('stays closed after stop', async () => {
    client.start()
    await until(() => status() === 'ready')
    client.stop()
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(status()).toBe('offline')
    expect(gateway.calls('connect')).toHaveLength(1)
  })
})
