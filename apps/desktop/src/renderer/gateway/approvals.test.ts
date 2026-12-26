import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeGateway, FakeRpcError, until } from '../../test-utils/fake-gateway'
import { ApprovalQueue } from './approvals'
import { GatewayClient } from './gateway-client'

let gateway: FakeGateway
let client: GatewayClient
let approvals: ApprovalQueue
let detach: () => void

const ids = () => approvals.state.getState().items.map((item) => item.id)
const ready = () => until(() => client.state.getState().status === 'ready' && gateway.calls('openclaw.approval.list').length > 0)

function record(id: string, request: object, { age = 0, life = 60_000 } = {}) {
  const createdAtMs = Date.now() - age
  return { id, request, createdAtMs, expiresAtMs: createdAtMs + life }
}
const command = (id: string, extra: object = {}, times = {}) =>
  record(id, { command: 'rm -r build', cwd: '/tmp/project', host: 'gateway', agentId: 'main', sessionKey: 'agent:main:main', ...extra }, times)

beforeEach(async () => {
  gateway = await FakeGateway.start()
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
  approvals = new ApprovalQueue(client)
  detach = approvals.attach()
})

afterEach(async () => {
  detach()
  client.stop()
  await gateway.stop()
})

describe('approval requests', () => {
  it('arrive over the connection, oldest first', async () => {
    client.start()
    await ready()
    gateway.event('exec.approval.requested', command('new'))
    gateway.event('plugin.approval.requested', record('old', { title: 'Send the mail', description: 'To Sam', severity: 'warning' }, { age: 5000 }))
    await until(() => ids().length === 2)
    expect(ids()).toEqual(['old', 'new'])
    expect(approvals.state.getState().items).toMatchObject([
      { kind: 'plugin', title: 'Send the mail', description: 'To Sam' },
      { kind: 'exec', command: 'rm -r build', folder: '/tmp/project' },
    ])
  })

  it('that were already waiting are shown after connecting', async () => {
    gateway.on('exec.approval.list', () => [command('waiting')])
    gateway.on('openclaw.approval.list', () => [
      record('setup', { title: 'Change a setting', description: 'Turn on search', command: 'config set', proposalHash: 'a'.repeat(64) }),
    ])
    client.start()
    await until(() => ids().length === 2)
    expect(approvals.state.getState().items.find((item) => item.id === 'setup')?.decisions).toEqual(['allow-once', 'deny'])
  })

  it('offer only the answers the Gateway will take', async () => {
    client.start()
    await ready()
    gateway.event('exec.approval.requested', command('full', {}, { age: 3 }))
    gateway.event('exec.approval.requested', command('once', { unavailableDecisions: ['allow-always'] }, { age: 2 }))
    gateway.event('exec.approval.requested', command('listed', { allowedDecisions: ['allow-once', 'deny'] }, { age: 1 }))
    gateway.event('exec.approval.requested', { ...command('watch-only'), canDecide: false })
    await until(() => ids().length === 3)
    expect(approvals.state.getState().items.map((item) => item.decisions)).toEqual([
      ['allow-once', 'allow-always', 'deny'],
      ['allow-once', 'deny'],
      ['allow-once', 'deny'],
    ])
  })

  it('disappear when someone else answers or time runs out', async () => {
    client.start()
    await ready()
    gateway.event('exec.approval.requested', command('elsewhere'))
    gateway.event('exec.approval.requested', command('short', {}, { life: 500 }))
    await until(() => ids().length === 2)
    gateway.event('exec.approval.resolved', { id: 'elsewhere', decision: 'deny', ts: 1 })
    await until(() => ids().length === 0)
  })

  it('that a restarted Gateway no longer knows are dropped', async () => {
    client.start()
    await ready()
    gateway.event('exec.approval.requested', command('gone'))
    await until(() => ids().length === 1)
    gateway.dropConnections()
    await until(() => ids().length === 0)
  })

  it('stay when only the refresh of their kind fails', async () => {
    client.start()
    await ready()
    gateway.event('exec.approval.requested', command('kept'))
    await until(() => ids().length === 1)
    gateway.on('exec.approval.list', () => {
      throw new FakeRpcError({ code: 'UNAVAILABLE', message: 'busy' })
    })
    const before = gateway.calls('exec.approval.list').length
    gateway.dropConnections()
    await until(() => gateway.calls('exec.approval.list').length > before && client.state.getState().status === 'ready')
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(ids()).toEqual(['kept'])
  })

  it('answered while the list is loading do not come back', async () => {
    let release = () => undefined as void
    gateway.on('exec.approval.list', async () => {
      await new Promise<void>((resolve) => (release = resolve))
      return [command('late')]
    })
    client.start()
    await until(() => gateway.calls('exec.approval.list').length === 1)
    gateway.event('exec.approval.resolved', { id: 'late', decision: 'deny', ts: 1 })
    gateway.event('exec.approval.requested', command('fresh'))
    await until(() => ids().includes('fresh'))
    release()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(ids()).toEqual(['fresh'])
  })
})

describe('answering', () => {
  beforeEach(async () => {
    client.start()
    await ready()
    gateway.event('exec.approval.requested', command('ask'))
    await until(() => ids().length === 1)
  })

  it('sends the answer and moves on', async () => {
    gateway.on('approval.resolve', ({ id }) => ({ applied: true, approval: { id } }))
    await approvals.answer('ask', 'allow-once')
    expect(gateway.calls('approval.resolve')).toEqual([{ id: 'ask', kind: 'exec', decision: 'allow-once' }])
    expect(ids()).toEqual([])
  })

  it('keeps the request when the answer did not get through', async () => {
    gateway.on('approval.resolve', () => {
      throw new FakeRpcError({ code: 'UNAVAILABLE', message: 'busy' })
    })
    await approvals.answer('ask', 'deny')
    expect(approvals.state.getState()).toMatchObject({ failed: 'ask', answering: null })
    expect(ids()).toEqual(['ask'])
  })

  it('drops a request that was settled in the meantime', async () => {
    gateway.on('approval.resolve', () => {
      throw new FakeRpcError({ code: 'INVALID_REQUEST', message: 'unknown or expired approval id' })
    })
    await approvals.answer('ask', 'allow-once')
    expect(ids()).toEqual([])
    expect(approvals.state.getState().failed).toBeNull()
  })
})
