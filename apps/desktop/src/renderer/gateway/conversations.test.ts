import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeGateway, FakeRpcError, until } from '../../test-utils/fake-gateway'
import { ConversationList, toConversation } from './conversations'
import { GatewayClient } from './gateway-client'

let gateway: FakeGateway
let client: GatewayClient
let list: ConversationList
let detach: () => void
let rows: any[]

const keys = () => list.state.getState().items.map((item) => item.key)
const row = (key: string, extra: object = {}) => ({ key, kind: 'direct', sessionId: `id-${key}`, updatedAt: 5, ...extra })

beforeEach(async () => {
  rows = [row('agent:main:main', { isMain: true }), row('agent:main:dashboard:1', { derivedTitle: 'Trip to Rome' })]
  gateway = await FakeGateway.start()
  gateway
    .on('sessions.subscribe', () => ({ subscribed: true }))
    .on('sessions.unsubscribe', () => ({ subscribed: false }))
    .on('sessions.list', ({ search }) => ({
      sessions: search ? rows.filter((item) => item.derivedTitle?.toLowerCase().includes(search.toLowerCase())) : rows,
    }))
  client = new GatewayClient({
    url: async () => gateway.url,
    token: async () => 'token',
    signDevice: async () => null,
    appVersion: async () => '1',
    platform: 'test',
    locale: 'en',
    userAgent: 'test',
    retryDelayMs: () => 10,
  })
  list = new ConversationList(client)
  detach = list.attach()
  client.start()
  await until(() => list.state.getState().status === 'ready')
})

afterEach(async () => {
  detach()
  client.stop()
  await gateway.stop()
})

describe('what a row means', () => {
  it('prefers the name the user gave it', () => {
    expect(toConversation(row('k', { label: 'Rome', derivedTitle: 'Trip' })).title).toBe('Rome')
    expect(toConversation(row('k', { derivedTitle: 'Trip' })).title).toBe('Trip')
    expect(toConversation(row('k')).title).toBeUndefined()
  })

  it.each([
    ['agent:main:telegram:direct:42', {}, true],
    ['agent:main:direct:42', {}, true],
    ['agent:main:slack:work:direct:42', {}, true],
    ['agent:main:whatsapp:group:7', {}, true],
    ['agent:main:cron:daily', {}, true],
    ['agent:main:other', { createdVia: 'channel' }, true],
    ['agent:main:dashboard:1', { sendDisabledReason: 'viewer' }, true],
    ['agent:main:dashboard:1', { createdVia: 'operator' }, false],
    ['agent:main:main', { isMain: true, channel: 'telegram' }, false],
  ])('%s %o is read-only: %s', (key, extra, readOnly) => {
    expect(toConversation(row(key, extra)).readOnly).toBe(readOnly)
  })
})

describe('the list', () => {
  it('includes conversations the Gateway put away after a week', () => {
    expect(gateway.calls('sessions.list')[0]).toMatchObject({ archived: 'all' })
    expect(keys()).toEqual(['agent:main:main', 'agent:main:dashboard:1'])
  })

  it('follows changes without asking all the time', async () => {
    const before = gateway.calls('sessions.list').length
    rows = [...rows, row('agent:main:dashboard:2')]
    gateway.event('sessions.changed', { reason: 'create' })
    gateway.event('sessions.changed', { reason: 'patch' })
    await until(() => keys().length === 3)
    expect(gateway.calls('sessions.list').length).toBe(before + 1)
  })

  it('finds words in titles and in messages', async () => {
    gateway.on('sessions.search', () => ({
      results: [
        { sessionKey: 'agent:main:main', sessionId: 's', messageId: 'm', role: 'user', timestamp: 1, snippet: 'flights to Rome', score: 1 },
        { sessionKey: 'agent:main:main', sessionId: 's', messageId: 'n', role: 'user', timestamp: 1, snippet: 'Rome again', score: 1 },
      ],
      sessions: [rows[0]],
    }))
    await list.search('rome')
    expect(keys()).toEqual(['agent:main:dashboard:1', 'agent:main:main'])
    expect(list.state.getState().items[1].preview).toBe('flights to Rome')
    await list.search('')
    expect(keys()).toHaveLength(2)
  })

  it('still finds titles when the message search is not available', async () => {
    gateway.on('sessions.search', () => {
      throw new FakeRpcError({ code: 'UNAVAILABLE', message: 'indexing' })
    })
    await list.search('rome')
    expect(keys()).toEqual(['agent:main:dashboard:1'])
  })

  it('says so when it cannot be loaded', async () => {
    gateway.on('sessions.list', () => {
      throw new FakeRpcError({ code: 'UNAVAILABLE', message: 'busy' })
    })
    await list.refresh()
    expect(list.state.getState().status).toBe('failed')
  })
})

describe('changing conversations', () => {
  const chat = () => toConversation(rows[1])

  it('starts a new one', async () => {
    gateway.on('sessions.create', () => ({ ok: true, key: 'agent:main:dashboard:new' }))
    expect(await list.create()).toBe('agent:main:dashboard:new')
  })

  it('renames one and takes the name back', async () => {
    gateway.on('sessions.patch', () => ({ ok: true }))
    await list.rename(chat(), '  Rome  ')
    await list.rename(chat(), ' ')
    expect(gateway.calls('sessions.patch')).toEqual([
      { key: 'agent:main:dashboard:1', label: 'Rome' },
      { key: 'agent:main:dashboard:1', label: null },
    ])
  })

  it('deletes one for good, but only the one the user saw', async () => {
    gateway.on('sessions.delete', () => {
      rows = rows.slice(0, 1)
      return { ok: true, key: 'k', deleted: true, archived: [], purgeStatus: 'purged' }
    })
    await list.remove(chat())
    expect(gateway.calls('sessions.delete')).toEqual([
      { key: 'agent:main:dashboard:1', purge: true, expectedSessionId: 'id-agent:main:dashboard:1' },
    ])
    expect(keys()).toEqual(['agent:main:main'])
  })

  it('starts the main conversation over, because it cannot be deleted', async () => {
    gateway.on('sessions.reset', () => ({ ok: true }))
    await list.remove(toConversation(rows[0]))
    expect(gateway.calls('sessions.reset')).toEqual([{ key: 'agent:main:main', reason: 'reset' }])
    expect(gateway.calls('sessions.delete')).toEqual([])
  })

  it('passes a refusal on', async () => {
    gateway.on('sessions.delete', () => {
      throw new FakeRpcError({ code: 'UNAVAILABLE', message: 'still running' })
    })
    await expect(list.remove(chat())).rejects.toThrow('still running')
  })
})

describe('the model of a conversation', () => {
  it.each([
    ['what the assistant uses by default', { modelProvider: 'xai', model: 'grok-4.7' }, { model: 'xai/grok-4.7', hasOwnModel: false }],
    ['one the user picked', { modelProvider: 'xai', model: 'grok-4.7', modelOverrideSource: 'user' }, { model: 'xai/grok-4.7', hasOwnModel: true }],
    ['a backup that stepped in', { modelProvider: 'xai', model: 'grok-4.7', modelOverrideSource: 'auto' }, { model: 'xai/grok-4.7', hasOwnModel: false }],
    ['unknown', {}, { model: undefined, hasOwnModel: false }],
  ])('is %s', (_, extra, expected) => {
    expect(toConversation(row('agent:main:main', extra))).toMatchObject(expected)
  })
})
