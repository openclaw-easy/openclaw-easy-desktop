import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMergePatch } from '../../shared/channelAccess'
import {
  approveDmAccess,
  attachDmAccess,
  dismissDmAccess,
  parseDmAccessRequests,
  refreshDmAccess,
  useDmAccessStore,
} from './dmAccessStore'

const raw = (id: string, over: any = {}) => ({
  requestId: id,
  channel: 'telegram',
  channelLabel: 'Telegram',
  accountId: 'default',
  senderId: `sender-${id}`,
  senderLabel: 'telegramUserId',
  notifySupported: true,
  metadata: { firstName: 'Ada', lastName: 'L', username: 'ada' },
  ...over,
})
const flush = () => vi.advanceTimersByTimeAsync(0)
const ids = () => useDmAccessStore.getState().requests.map((r) => r.requestId)

let detach: (() => void) | undefined
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  detach?.()
  detach = undefined
  vi.useRealTimers()
})

describe('parseDmAccessRequests', () => {
  it('reads who is asking on each channel', () => {
    const parsed = parseDmAccessRequests({
      requests: [raw('a'), raw('b', { metadata: { name: 'Bo', tag: 'bo#1' } }), raw('c', { metadata: undefined })],
    })
    expect(parsed.map((r) => r.senderName)).toEqual(['Ada L', 'Bo', null])
    expect(parsed[0]).toMatchObject({ requestId: 'a', channelLabel: 'Telegram', senderId: 'sender-a' })
  })

  it('cleans names chosen by strangers', () => {
    const [first, second] = parseDmAccessRequests({
      requests: [
        raw('a', { metadata: { name: '\u202Eevil\u0007\n' } }),
        raw('b', { metadata: { name: 'x'.repeat(500) } }),
      ],
    })
    expect(first.senderName).toBe('evil')
    expect(second.senderName!.length).toBeLessThanOrEqual(61)
  })

  it('skips malformed rows', () => {
    expect(parseDmAccessRequests(undefined)).toEqual([])
    expect(parseDmAccessRequests({ requests: [null, {}, raw('a', { senderId: '' })] })).toEqual([])
  })
})

/** A gateway with one pending request that keeps its config like the real one. */
function gatewayWith(config: any, pending: any = raw('a')) {
  const state = { config, pending: [pending], sent: [] as any[], native: [] as any[] }
  const request = vi.fn(async (method: string, params: any): Promise<any> => {
    if (method === 'channels.pairing.list') return { requests: [...state.pending] }
    if (method === 'config.get') return { hash: 'h', sourceConfig: state.config }
    if (method === 'config.patch') state.config = applyMergePatch(state.config, JSON.parse(params.raw))
    if (method === 'channels.pairing.approve') state.native.push(params)
    if (method.startsWith('channels.pairing.')) state.pending = []
    if (method === 'send') state.sent.push(params)
    return {}
  })
  detach = attachDmAccess(request, 60_000)
  return { state, request }
}
const approveFirst = async (isOwner: boolean) => {
  await flush()
  await approveDmAccess(useDmAccessStore.getState().requests[0], { isOwner, notice: 'Welcome' })
  await flush()
}

describe('approving a person', () => {
  it('lists them as allowed, without making them the owner', async () => {
    const { state } = gatewayWith({ channels: { telegram: { dmPolicy: 'pairing', allowFrom: ['7'] } } })
    await approveFirst(false)
    expect(state.config.channels.telegram).toMatchObject({ dmPolicy: 'pairing', allowFrom: ['7', 'sender-a'] })
    expect(state.config.commands).toBeUndefined()
    expect(ids()).toEqual([])
    expect(state.sent).toEqual([expect.objectContaining({ channel: 'telegram', to: 'sender-a', message: 'Welcome' })])
  })

  it('makes them the owner only when the user says it is them', async () => {
    const { state } = gatewayWith(
      { channels: { discord: { dmPolicy: 'pairing' } }, commands: { ownerAllowFrom: ['telegram:1'] } },
      raw('a', { channel: 'discord' }),
    )
    await approveFirst(true)
    expect(state.config.channels.discord.allowFrom).toEqual(['sender-a'])
    expect(state.config.commands.ownerAllowFrom).toEqual(['telegram:1', 'discord:user:sender-a'])
    expect(state.sent[0].to).toBe('user:sender-a')
  })

  it('leaves the approval to the gateway where an account or chat app keeps its own list', async () => {
    const accounts = { work: { dmPolicy: 'pairing', allowFrom: ['7'] } }
    const own = gatewayWith({ channels: { telegram: { accounts } } }, raw('a', { accountId: 'work' }))
    await approveFirst(true)
    expect(own.state.native).toEqual([
      { channel: 'telegram', accountId: 'work', requestId: 'a', notify: true, bootstrapCommandOwner: true },
    ])
    expect(own.state.config.channels.telegram).toEqual({ accounts })
    detach?.()

    const other = gatewayWith({ channels: { signal: { dmPolicy: 'pairing' } } }, raw('a', { channel: 'signal' }))
    await approveFirst(false)
    expect(other.state.native).toEqual([{ channel: 'signal', accountId: 'default', requestId: 'a', notify: true }])
  })

  it('still counts as approved when the welcome message cannot be sent', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { state, request } = gatewayWith({ channels: { telegram: { dmPolicy: 'pairing' } } })
    const answer = request.getMockImplementation()!
    request.mockImplementation(async (method, params) => {
      if (method === 'send') throw new Error('offline')
      return answer(method, params)
    })
    await approveFirst(false)
    expect(state.config.channels.telegram.allowFrom).toEqual(['sender-a'])
    expect(ids()).toEqual([])
  })
})

describe('approval queue', () => {
  it('loads on connect, keeps polling, and stops when the gateway goes away', async () => {
    const pending = [raw('a')]
    const request = vi.fn(async () => ({ requests: [...pending] }))
    detach = attachDmAccess(request, 1000)
    await flush()
    expect(request).toHaveBeenCalledWith('channels.pairing.list', {})
    expect(ids()).toEqual(['a'])

    pending.push(raw('b'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(ids()).toEqual(['a', 'b'])

    detach()
    expect(useDmAccessStore.getState()).toEqual({ status: 'offline', requests: [] })
    const calls = request.mock.calls.length
    await vi.advanceTimersByTimeAsync(5000)
    expect(request).toHaveBeenCalledTimes(calls)
  })

  it('does not bring an approved sender back from a list that was already loading', async () => {
    let finishStale!: (v: any) => void
    let lists = 0
    const request = vi.fn((method: string) => {
      if (method === 'config.get') return Promise.resolve({ sourceConfig: { channels: { telegram: {} } } })
      if (!method.endsWith('list')) return Promise.resolve({})
      lists++
      if (lists === 1) return Promise.resolve({ requests: [raw('a')] })
      if (lists === 2) return new Promise((resolve) => (finishStale = resolve))
      return Promise.resolve({ requests: [] })
    })
    detach = attachDmAccess(request, 60_000)
    await flush()
    const [entry] = useDmAccessStore.getState().requests
    void refreshDmAccess()
    await approveDmAccess(entry, { isOwner: false, notice: 'Welcome' })
    await flush()
    finishStale({ requests: [raw('a')] })
    await flush()
    expect(ids()).toEqual([])
  })

  it('keeps the request when approving or dismissing fails', async () => {
    const request = vi.fn(async (method: string) => {
      if (method.endsWith('list')) return { requests: [raw('a')] }
      throw new Error('nope')
    })
    detach = attachDmAccess(request, 60_000)
    await flush()
    const [entry] = useDmAccessStore.getState().requests
    await expect(approveDmAccess(entry, { isOwner: false, notice: 'Welcome' })).rejects.toThrow('nope')
    await expect(dismissDmAccess(entry)).rejects.toThrow('nope')
    expect(ids()).toEqual(['a'])
  })

  it('reports an older gateway without an approval queue instead of showing an empty list', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    detach = attachDmAccess(async () => Promise.reject(new Error('unknown method')), 60_000)
    await flush()
    expect(useDmAccessStore.getState().status).toBe('error')
  })
})
