import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachGateway } from './gatewayStore'
import { expectChannelChange, readChannelStatuses, useChannelStatusStore, watchChannelStatus } from './channelStatusStore'

const account = (over: any = {}) => ({ accountId: 'default', enabled: true, configured: true, running: true, ...over })
const report = (channelAccounts: any, statusIssues: any[] = []) => ({ channelAccounts, statusIssues })
const state = (accounts: any[], issues: any[] = [], id = 'telegram') =>
  readChannelStatuses(report({ [id]: accounts }, issues))[id]

describe('readChannelStatuses', () => {
  it('lists only chat apps that are switched on and set up', () => {
    const statuses = readChannelStatuses(
      report({
        telegram: [account({ connected: true })],
        discord: [account({ configured: false, running: false })],
        slack: [account({ enabled: false, running: false })],
        line: [],
      }),
    )
    expect(Object.keys(statuses)).toEqual(['telegram'])
  })

  it('says connected only while the bot really is', () => {
    expect(state([account({ connected: true })]).state).toBe('connected')
    expect(state([account()]).state).toBe('connected')
    expect(state([account({ connected: false })]).state).toBe('starting')
    expect(state([account({ running: false })]).state).toBe('starting')
    expect(state([account({ running: false, lastError: '401: Unauthorized' })])).toMatchObject({
      state: 'problem',
      detail: '401: Unauthorized',
    })
    expect(state([account({ connected: false, lastError: 'timeout' })]).state).toBe('problem')
    expect(state([account({ running: false, lastStopAt: 5 })]).state).toBe('problem')
    expect(state([account({ running: false, lastStopAt: 5, restartPending: true })]).state).toBe('starting')
  })

  it('ignores an old error once the bot is connected again', () => {
    expect(state([account({ connected: true, lastError: 'timeout' })])).toEqual({ state: 'connected' })
  })

  it('passes on what the assistant found wrong with the setup', () => {
    const issue = { channel: 'discord', accountId: 'default', kind: 'intent', message: 'Message Content Intent is disabled' }
    expect(state([account({ connected: true })], [issue], 'discord')).toEqual({
      state: 'connected',
      issue: 'intent',
      detail: 'Message Content Intent is disabled',
    })
    expect(state([account()], [{ ...issue, channel: 'slack' }], 'discord').issue).toBeUndefined()
  })

  it('counts WhatsApp only when a phone is linked, or was and got signed out', () => {
    const whatsapp = (over: any) => state([account(over)], [], 'whatsapp')
    expect(whatsapp({ linked: false, running: false })).toBeUndefined()
    expect(whatsapp({ linked: true, connected: true }).state).toBe('connected')
    expect(whatsapp({ linked: false, configured: false, healthState: 'logged-out', running: false })).toMatchObject({
      state: 'problem',
      issue: 'auth',
    })
  })

  it('shows the best state and the latest message of several accounts', () => {
    expect(
      state([
        account({ running: false, lastError: 'boom', lastInboundAt: 10 }),
        account({ accountId: 'b', connected: true, lastInboundAt: 20 }),
      ]),
    ).toMatchObject({ state: 'connected', lastInboundAt: 20 })
  })

  it('survives answers of an unknown shape', () => {
    expect(readChannelStatuses(undefined)).toEqual({})
    expect(readChannelStatuses({ channelAccounts: { telegram: null }, statusIssues: {} })).toEqual({})
  })
})

describe('watchChannelStatus', () => {
  let stop: (() => void) | undefined
  let detach: (() => void) | undefined
  const statuses = () => useChannelStatusStore.getState().statuses
  const saved = async () => ['telegram', 'slack']

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { electronAPI: { getConnectedChannels: saved } })
    useChannelStatusStore.setState({ statuses: {} })
  })
  afterEach(() => {
    stop?.()
    detach?.()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('shows what is set up while the assistant is off, and the live state once it runs', async () => {
    stop = watchChannelStatus()
    await vi.advanceTimersByTimeAsync(0)
    expect(statuses()).toEqual({ telegram: { state: 'offline' }, slack: { state: 'offline' } })

    detach = attachGateway(async () => report({ telegram: [account({ connected: true })] }))
    await vi.advanceTimersByTimeAsync(0)
    expect(statuses()).toEqual({ telegram: { state: 'connected' } })
  })

  it('does not flicker when the connection is replaced', async () => {
    const live = async () => report({ telegram: [account({ connected: true })] })
    detach = attachGateway(live)
    stop = watchChannelStatus()
    await vi.advanceTimersByTimeAsync(0)
    detach()
    await vi.advanceTimersByTimeAsync(1000)
    expect(statuses().telegram.state).toBe('connected')
    detach = attachGateway(live)
    await vi.advanceTimersByTimeAsync(5000)
    expect(statuses().telegram.state).toBe('connected')
    detach()
    await vi.advanceTimersByTimeAsync(5000)
    expect(statuses().telegram.state).toBe('offline')
  })

  it('keeps the last known state when one check fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    let fail = false
    detach = attachGateway(async () => {
      if (fail) throw new Error('timeout')
      return report({ telegram: [account({ connected: true })] })
    })
    stop = watchChannelStatus()
    await vi.advanceTimersByTimeAsync(0)
    fail = true
    await vi.advanceTimersByTimeAsync(60_000)
    expect(statuses().telegram.state).toBe('connected')
  })

  it('shows a newly connected app while the assistant is still loading it', async () => {
    let accounts: Record<string, any[]> = {}
    detach = attachGateway(async () => report(accounts))
    stop = watchChannelStatus()
    await vi.advanceTimersByTimeAsync(0)
    expectChannelChange('slack')
    expect(statuses()).toEqual({ slack: { state: 'starting' } })
    await vi.advanceTimersByTimeAsync(4000)
    expect(statuses()).toEqual({ slack: { state: 'starting' } })

    accounts = { slack: [account({ connected: true })] }
    await vi.advanceTimersByTimeAsync(2000)
    expect(statuses()).toEqual({ slack: { state: 'connected' } })
    accounts = {}
    await vi.advanceTimersByTimeAsync(2000)
    expect(statuses()).toEqual({})

    expectChannelChange('slack')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(statuses()).toEqual({})
  })
})
