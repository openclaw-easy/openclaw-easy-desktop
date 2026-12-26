import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeGateway, FakeRpcError, until } from '../../test-utils/fake-gateway'
import { ActivityFeed, fromLogs, fromRecords } from './activity'
import { GatewayClient } from './gateway-client'

let sequence = 0
const common = () => {
  sequence++
  return { schemaVersion: 1, eventId: `e${sequence}`, sequence, sourceSequence: sequence, occurredAt: 1000 + sequence, redaction: 'metadata_only' }
}
const agent = (runId: string, sessionKey: string) => ({
  ...common(),
  actor: { type: 'agent', id: 'main' },
  agentId: 'main',
  sessionKey,
  runId,
})
const run = (runId: string, sessionKey = 'agent:main:main', status = 'succeeded') => ({
  ...agent(runId, sessionKey),
  eventType: 'agent_run',
  kind: 'agent_run',
  action: status === 'started' ? 'agent.run.started' : 'agent.run.finished',
  status,
  ...({ failed: { errorCode: 'run_failed' }, cancelled: { errorCode: 'run_cancelled' }, timed_out: { errorCode: 'run_timed_out' } }[status] ?? {}),
})
const tool = (runId: string, toolName: string, status = 'succeeded') => ({
  ...agent(runId, 'agent:main:main'),
  eventType: 'tool_action',
  kind: 'tool_action',
  toolName,
  action: status === 'started' ? 'tool.action.started' : 'tool.action.finished',
  status,
  ...(status === 'failed' ? { errorCode: 'tool_failed' } : {}),
})
const message = (extra: object) => ({ ...common(), channel: 'telegram', conversationKind: 'direct', kind: 'message', ...extra })
const received = (extra: object = {}) =>
  message({
    eventType: 'inbound_message',
    action: 'message.inbound.processed',
    direction: 'inbound',
    actor: { type: 'system', id: 'gateway' },
    status: 'succeeded',
    outcome: 'completed',
    ...extra,
  })
const sent = (extra: object = {}) =>
  message({
    eventType: 'outbound_message',
    action: 'message.outbound.finished',
    direction: 'outbound',
    actor: { type: 'agent', id: 'main' },
    status: 'succeeded',
    outcome: 'sent',
    ...extra,
  })

describe('what the assistant did', () => {
  it('shows one line per finished answer, with the tools it used', () => {
    const items = fromRecords([
      run('r1'),
      tool('r1', 'web_fetch', 'failed'),
      tool('r1', 'web_search'),
      tool('r1', 'web_search', 'started'),
      run('r1', undefined, 'started'),
      tool('r2', 'exec'),
      run('r2', undefined, 'started'),
    ])
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ text: 'replied', group: 'messages', failed: false, tools: ['web_search', 'web_fetch'] })
  })

  it.each([
    ['agent:main:telegram:direct:42', 'telegram'],
    ['agent:main:slack:work:channel:c1', 'slack'],
    ['agent:main:main', undefined],
    ['agent:main:direct:42', undefined],
    ['agent:main:dashboard:abc', undefined],
  ])('knows where %s took place', (sessionKey, channel) => {
    expect(fromRecords([run('r', sessionKey)])[0].channel).toBe(channel)
  })

  it('tells scheduled tasks apart from answers', () => {
    expect(fromRecords([run('r', 'agent:main:cron:daily:run:1')])[0]).toMatchObject({ text: 'taskRan', group: 'system' })
    expect(fromRecords([run('r', 'agent:main:cron:daily', 'failed')])[0]).toMatchObject({ text: 'taskFailed', failed: true })
  })

  it.each([
    ['failed', 'replyFailed', true],
    ['timed_out', 'replyFailed', true],
    ['cancelled', 'replyStopped', false],
  ])('an answer that %s reads %s', (status, text, failed) => {
    expect(fromRecords([run('r', undefined, status)])[0]).toMatchObject({ text, failed })
  })

  it('shows messages when the Gateway records them', () => {
    const items = fromRecords([
      sent(),
      sent({ status: 'failed', outcome: 'failed', errorCode: 'message_delivery_failed', failureStage: 'queue' }),
      sent({ status: 'blocked', outcome: 'suppressed', reasonCode: 'no_visible_payload' }),
      received(),
      received({ status: 'failed', outcome: 'failed', errorCode: 'message_processing_failed' }),
      received({ status: 'blocked', outcome: 'skipped', reasonCode: 'duplicate' }),
    ])
    expect(items.map((item) => item.text)).toEqual(['sent', 'sendFailed', 'received', 'receiveFailed'])
    expect(items[0]).toMatchObject({ channel: 'telegram', group: 'messages' })
  })
})

describe('what the log tells', () => {
  const at = '2026-12-26T10:00:00.000+01:00'

  it.each([
    [`${at} [gateway] gateway ready`, { text: 'ready' }],
    [`${at} [gateway] ready (5 plugins)`, { text: 'ready' }],
    [`${at} [gateway] agent model: openai/gpt-5.5 (thinking: low)`, { text: 'usingModel', model: 'openai/gpt-5.5' }],
    [`${at} [whatsapp] [default] starting provider (+0)`, { text: 'connecting', channel: 'whatsapp' }],
    [`${at} [telegram] Telegram getUpdates conflict: 409.`, { text: 'telegramConflict', channel: 'telegram', failed: true }],
  ])('%s', (line, expected) => {
    expect(fromLogs([line])).toMatchObject([{ at: Date.parse(at), group: 'system', failed: false, ...expected }])
  })

  it('leaves out everything else', () => {
    expect(
      fromLogs([`${at} [ws] webchat connected`, `${at} [gateway] agent model: not configured (choose one)`, '[gateway] gateway ready', '']),
    ).toEqual([])
  })

  it('reads structured entries too', () => {
    expect(fromLogs([{ timestamp: at, message: '[gateway] gateway ready' }])).toHaveLength(1)
  })
})

describe('the feed', () => {
  let gateway: FakeGateway
  let client: GatewayClient
  let detach: () => void

  beforeEach(async () => {
    gateway = await FakeGateway.start()
    gateway.on('sessions.subscribe', () => ({ subscribed: true })).on('sessions.unsubscribe', () => ({ subscribed: false }))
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
  })
  afterEach(async () => {
    detach()
    client.stop()
    await gateway.stop()
  })

  it('loads the records and follows new ones', async () => {
    let events = [run('r1')]
    gateway.on('audit.activity.list', () => ({ events }))
    const feed = new ActivityFeed(client)
    detach = feed.attach()
    client.start()
    await until(() => feed.state.getState().items.length === 1)
    events = [run('r2'), ...events]
    gateway.event('sessions.changed', { phase: 'end' })
    await until(() => feed.state.getState().items.length === 2)
  })

  it('says so when the records cannot be read', async () => {
    gateway.on('audit.activity.list', () => {
      throw new FakeRpcError({ code: 'UNAVAILABLE', message: 'busy' })
    })
    const feed = new ActivityFeed(client)
    detach = feed.attach()
    client.start()
    await until(() => feed.state.getState().failed)
  })
})
