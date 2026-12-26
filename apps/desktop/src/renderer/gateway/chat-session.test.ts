import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeGateway, FakeRpcError, until } from '../../test-utils/fake-gateway'
import { ChatSession } from './chat-session'
import { GatewayClient } from './gateway-client'

const KEY = 'agent:main:main'

let gateway: FakeGateway
let client: GatewayClient
let chat: ChatSession
let detach: () => void
/** What the fake Gateway has on record for the conversation. */
let transcript: any[]
let active: { hasActiveRun: boolean; activeRunIds?: string[] }
let inFlightRun: { runId: string; text: string; events?: object[] } | undefined
let pending: any[]

const state = () => chat.state.getState()
const said = () => state().rows.flatMap((row) => (row.kind === 'message' ? [`${row.role}: ${row.text}`] : []))

function userRow(runId: string, text: string) {
  return { role: 'user', content: text, timestamp: 1, idempotencyKey: `${runId}:user`, __openclaw: { id: `u-${runId}`, seq: 1 } }
}
function assistantRow(id: string, text: string) {
  return { role: 'assistant', content: [{ type: 'text', text }], timestamp: 2, __openclaw: { id, seq: 2 } }
}
function delta(runId: string, deltaText: string, extra: object = {}) {
  gateway.event('chat', { runId, sessionKey: KEY, seq: 1, state: 'delta', deltaText, ...extra })
}
function whole(text: string) {
  return { message: { role: 'assistant', content: [{ type: 'text', text }], timestamp: 1 } }
}
const final = (runId: string, sessionKey = KEY) => gateway.event('chat', { runId, sessionKey, seq: 9, state: 'final' })

beforeEach(async () => {
  transcript = []
  active = { hasActiveRun: false, activeRunIds: [] }
  inFlightRun = undefined
  pending = []
  gateway = await FakeGateway.start()
  gateway
    .on('chat.history', ({ sessionKey, limit }) => ({
      sessionKey,
      sessionId: 'session-1',
      messages: transcript.slice(-limit),
      hasMore: transcript.length > limit,
      pendingInputs: { items: pending, total: pending.length },
      sessionInfo: { key: sessionKey, kind: 'direct', ...active },
      ...(inFlightRun ? { inFlightRun } : {}),
    }))
    .on('chat.send', ({ idempotencyKey, message }) => {
      transcript.push(userRow(idempotencyKey, message))
      active = { hasActiveRun: true, activeRunIds: [idempotencyKey] }
      return { runId: idempotencyKey, status: 'started' }
    })
    .on('chat.abort', ({ runId }) => ({ ok: true, aborted: true, runIds: [runId] }))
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
  chat = new ChatSession(client, KEY)
  detach = chat.attach()
  client.start()
  await until(() => state().loaded)
})

afterEach(async () => {
  detach()
  client.stop()
  await gateway.stop()
})

async function sendAndStart(text: string): Promise<string> {
  await chat.send({ text })
  return gateway.calls('chat.send').at(-1).idempotencyKey
}
function finish(runId: string, answer: string) {
  transcript.push(assistantRow(`a-${runId}`, answer))
  active = { hasActiveRun: false, activeRunIds: [] }
  final(runId)
}

describe('a reply', () => {
  it('grows on screen and is replaced by the recorded answer', async () => {
    const runId = await sendAndStart('Tell me')
    delta(runId, 'Once', whole('Once'))
    delta(runId, ' upon')
    delta(runId, ' a time')
    await until(() => state().run?.text === 'Once upon a time')
    finish(runId, 'Once upon a time.')
    await until(() => state().run === null)
    expect(said()).toEqual(['user: Tell me', 'assistant: Once upon a time.'])
    expect(state().outbox).toEqual([])
  })

  it('names the tool that is running until text arrives', async () => {
    const runId = await sendAndStart('Weather?')
    gateway.event('agent', { runId, sessionKey: KEY, seq: 2, stream: 'tool', ts: 1, data: { phase: 'start', name: 'web_search', toolCallId: 't' } })
    await until(() => state().run?.tool === 'web_search')
    delta(runId, 'Sunny', whole('Sunny'))
    await until(() => state().run?.text === 'Sunny')
    expect(state().run?.tool).toBeNull()
  })

  describe('without a network', () => {
    const waiting = { phase: 'retrying', message: 'Waiting for network', reason: 'offline' }
    const status = (runId: string, data: object) =>
      gateway.event('agent', { runId, sessionKey: KEY, seq: 2, stream: 'run_status', ts: 1, data })

    it('says so until text arrives', async () => {
      const runId = await sendAndStart('Weather?')
      status(runId, waiting)
      await until(() => state().run?.offline === true)
      delta(runId, 'Sunny', whole('Sunny'))
      await until(() => state().run?.text === 'Sunny')
      expect(state().run?.offline).toBeFalsy()
    })

    it('stops saying so when the model is asked again', async () => {
      const runId = await sendAndStart('Weather?')
      status(runId, waiting)
      await until(() => state().run?.offline === true)
      status(runId, { phase: 'starting_model' })
      await until(() => !state().run?.offline)
    })

    it('still knows after the conversation was opened again', async () => {
      const runId = await sendAndStart('Weather?')
      inFlightRun = { runId, text: '', events: [{ stream: 'run_status', data: waiting }] }
      gateway.dropConnections()
      await until(() => state().run?.offline === true)
    })
  })

  it('ignores other conversations', async () => {
    const runId = await sendAndStart('Hi')
    gateway.event('chat', { runId: 'other', sessionKey: 'agent:main:cron:1', seq: 1, state: 'delta', deltaText: 'Nightly report', ...whole('Nightly report') })
    final('other', 'agent:main:cron:1')
    delta(runId, 'Hello', whole('Hello'))
    await until(() => state().run?.text === 'Hello')
    expect(state().run?.runId).toBe(runId)
  })

  it('only asks for the text of the open conversation', () => {
    expect(gateway.calls('connect')[0].caps).toContain('session-scoped-stream-deltas')
    expect(gateway.calls('sessions.messages.subscribe')).toEqual([{ key: KEY }])
  })
})

describe('stopping', () => {
  it('stops the run before any text has arrived', async () => {
    const runId = await sendAndStart('Long job')
    active = { hasActiveRun: false, activeRunIds: [] }
    await chat.stop()
    expect(gateway.calls('chat.abort')).toEqual([{ sessionKey: KEY, runId, userInitiated: true }])
    expect(state().run).toBeNull()
  })

  it('stops the whole conversation when the run is not named', async () => {
    active = { hasActiveRun: true }
    gateway.dropConnections()
    await until(() => state().run !== null)
    expect(state().run?.runId).toBeNull()
    await chat.stop()
    expect(gateway.calls('chat.abort')).toEqual([{ sessionKey: KEY, userInitiated: true }])
  })

  it('says so when stopping fails and keeps showing the run', async () => {
    await sendAndStart('Long job')
    gateway.on('chat.abort', () => {
      throw new FakeRpcError({ code: 'UNAVAILABLE', message: 'busy' })
    })
    await chat.stop()
    expect(state().problem?.kind).toBe('stop-failed')
    expect(state().run).toMatchObject({ stopping: false })
  })
})

describe('sending', () => {
  it('keeps a message that was refused and sends the same one again', async () => {
    const accept = gateway.on.bind(gateway)
    accept('chat.send', () => {
      throw new FakeRpcError({ code: 'UNAVAILABLE', message: 'try later', retryable: true })
    })
    expect(await chat.send({ text: 'Hello', attachments: [{ fileName: 'a.png', mimeType: 'image/png', content: 'AAAA' }] })).toBe(false)
    expect(state().outbox).toMatchObject([{ text: 'Hello', delivery: 'failed', error: 'try later' }])
    expect(state().run).toBeNull()

    accept('chat.send', ({ idempotencyKey }) => ({ runId: idempotencyKey, status: 'started' }))
    await chat.retry(state().outbox[0].runId)
    const [first, second] = gateway.calls('chat.send')
    expect(second).toEqual(first)
    expect(state().outbox).toMatchObject([{ delivery: 'sent' }])
  })

  it('uses a new key when the Gateway used up the old one', async () => {
    gateway.on('chat.send', () => {
      throw new FakeRpcError({ code: 'UNAVAILABLE', message: 'failed', details: { reason: 'chat-input-failed' } })
    })
    await chat.send({ text: 'Hello' })
    await chat.retry(state().outbox[0].runId)
    const [first, second] = gateway.calls('chat.send')
    expect(second.idempotencyKey).not.toBe(first.idempotencyKey)
  })

  it('finds out after a dropped connection that the message did arrive', async () => {
    gateway.on('chat.send', ({ idempotencyKey, message }) => {
      transcript.push(userRow(idempotencyKey, message))
      gateway.dropConnections()
      return new Promise(() => undefined)
    })
    expect(await chat.send({ text: 'Hello' })).toBe(false)
    await until(() => said().length === 1)
    expect(state().outbox).toEqual([])
  })

  it('brings back a conversation the Gateway had put away', async () => {
    let archived = true
    const history = { sessionKey: KEY, sessionId: 's', messages: [], pendingInputs: { items: [], total: 0 } }
    gateway
      .on('chat.history', () => ({ ...history, sessionInfo: { key: KEY, kind: 'direct', archived, hasActiveRun: false, activeRunIds: [] } }))
      .on('sessions.patch', (params) => {
        archived = params.archived
        return { ok: true }
      })
      .on('chat.send', ({ idempotencyKey }) => {
        if (archived) throw new FakeRpcError({ code: 'INVALID_REQUEST', message: `Session "${KEY}" is archived. Restore it before starting new work.` })
        return { runId: idempotencyKey, status: 'started' }
      })
    // It was put away while this conversation was open, so the first try cannot know.
    expect(await chat.send({ text: 'Still there?' })).toBe(false)
    await until(() => state().conversation?.archived === true)
    expect(await chat.retry(state().outbox[0].runId)).toBe(true)
    expect(gateway.calls('sessions.patch')).toEqual([{ key: KEY, archived: false }])
  })

  it('drops a failed message when the user discards it', async () => {
    client.stop()
    await chat.send({ text: 'Hello' })
    chat.discard(state().outbox[0].runId)
    expect(state().outbox).toEqual([])
  })

  it('queues a message written while the assistant is working', async () => {
    const first = await sendAndStart('First')
    gateway.on('chat.send', ({ idempotencyKey, message }) => {
      pending = [{ id: 'p1', runId: idempotencyKey, message: { role: 'user', content: message }, acceptedAt: 1, state: 'queued', queued: true }]
      return { runId: idempotencyKey, status: 'started' }
    })
    await chat.send({ text: 'Second' })
    const second = gateway.calls('chat.send')[1]
    expect(second.queueMode).toBe('followup')
    expect(gateway.calls('chat.send')[0].queueMode).toBeUndefined()

    finish(first, 'One')
    await until(() => said().includes('assistant: One'))
    expect(state().outbox).toMatchObject([{ text: 'Second', delivery: 'sent' }])

    pending = []
    transcript.push(userRow(second.idempotencyKey, 'Second'))
    delta(second.idempotencyKey, 'Two', whole('Two'))
    await until(() => state().run?.runId === second.idempotencyKey)
    finish(second.idempotencyKey, 'Two')
    await until(() => state().run === null)
    expect(said()).toEqual(['user: First', 'assistant: One', 'user: Second', 'assistant: Two'])
    expect(state().outbox).toEqual([])
  })

  it('offers to send a queued message again when the Gateway let go of it', async () => {
    const first = await sendAndStart('First')
    gateway.on('chat.send', ({ idempotencyKey, message }) => {
      pending = [{ id: 'p1', runId: idempotencyKey, message: { role: 'user', content: message }, acceptedAt: 1, state: 'interrupted' }]
      return { runId: idempotencyKey, status: 'started' }
    })
    await chat.send({ text: 'Second' })
    finish(first, 'One')
    await until(() => state().outbox[0]?.delivery === 'failed')
    expect(state().outbox).toMatchObject([{ text: 'Second', spent: true }])
  })

  it('keeps showing a picture the user sent once history has the message', async () => {
    await chat.send({ text: 'Look', attachments: [{ fileName: 'cat.png', mimeType: 'image/png', content: 'AAAA' }] })
    finish(gateway.calls('chat.send')[0].idempotencyKey, 'A cat')
    await until(() => said().includes('assistant: A cat'))
    expect(state().rows[0]).toMatchObject({ media: [{ type: 'image', dataUrl: 'data:image/png;base64,AAAA' }] })
  })
})

describe('after a reconnect', () => {
  it('shows the answer that finished while the connection was down', async () => {
    const runId = await sendAndStart('Hi')
    delta(runId, 'Hal', whole('Hal'))
    await until(() => state().run?.text === 'Hal')
    transcript.push(assistantRow('a', 'Hallo!'))
    active = { hasActiveRun: false, activeRunIds: [] }
    gateway.dropConnections()
    await until(() => state().run === null)
    expect(said()).toEqual(['user: Hi', 'assistant: Hallo!'])
  })

  it('picks up a reply that is still being written', async () => {
    const runId = await sendAndStart('Hi')
    inFlightRun = { runId, text: 'So far so' }
    gateway.dropConnections()
    await until(() => state().run?.text === 'So far so')
    delta(runId, ' good')
    await until(() => state().run?.text === 'So far so good')
  })
})

describe('when a run fails', () => {
  const picture = { fileName: 'cat.png', mimeType: 'image/png', content: 'AAAA' }
  const fail = (runId: string, extra: object) => {
    active = { hasActiveRun: false, activeRunIds: [] }
    gateway.event('chat', { runId, sessionKey: KEY, seq: 3, state: 'error', ...extra })
  }

  it('tells that credit is missing', async () => {
    fail(await sendAndStart('Hi'), {
      errorMessage: '⚠️ You exceeded your current quota',
      errorKind: 'rate_limit',
      errorDetail: { provider: 'openai', failoverReason: 'rate_limit', httpStatus: 402 },
    })
    await until(() => state().run === null)
    expect(state().problem).toEqual({ kind: 'provider-credit', text: 'You exceeded your current quota' })
  })

  it('recognises a rate limit', async () => {
    fail(await sendAndStart('Hi'), { errorMessage: 'Slow down', errorKind: 'rate_limit' })
    await until(() => state().problem !== null)
    expect(state().problem).toEqual({ kind: 'rate-limit', text: 'Slow down' })
  })

  it('can ask again after a failed answer', async () => {
    await chat.send({ text: 'What is in it?', attachments: [picture] })
    const [first] = gateway.calls('chat.send')
    fail(first.idempotencyKey, { errorMessage: 'The provider is overloaded' })
    await until(() => state().rows.length === 1 && !state().run)
    expect(chat.unanswered()).toEqual({ text: 'What is in it?', attachments: [picture] })

    await chat.send(chat.unanswered()!)
    const [, second] = gateway.calls('chat.send')
    expect(second).toMatchObject({ message: 'What is in it?', attachments: [picture] })
    expect(second.idempotencyKey).not.toBe(first.idempotencyKey)
    expect(state().problem).toBeNull()
    expect(chat.unanswered()).toBeNull()
  })

  it('can ask again when the failure is on record', async () => {
    transcript = [userRow('r1', 'Hello'), { role: 'custom', openclawRunError: { runId: 'r1', summary: 'No answer' }, __openclaw: { id: 'f' } }]
    chat.open('agent:main:other')
    await until(() => state().rows.length === 2)
    expect(chat.unanswered()).toEqual({ text: 'Hello', attachments: [] })
  })

  it('does not offer to ask again without a file that is no longer here', async () => {
    const withFile = { ...userRow('r1', 'Read this'), __openclaw: { id: 'u', media: [{ fileName: 'a.pdf', contentType: 'application/pdf' }] } }
    transcript = [withFile, { role: 'custom', openclawRunError: { runId: 'r1', summary: 'No answer' }, __openclaw: { id: 'f' } }]
    chat.open('agent:main:other')
    await until(() => state().rows.length === 2)
    expect(chat.unanswered()).toBeNull()
  })

  it('does not offer to ask again after an answer', async () => {
    transcript = [userRow('r1', 'Hello'), assistantRow('a1', 'Hi')]
    chat.open('agent:main:other')
    await until(() => state().rows.length === 2)
    expect(chat.unanswered()).toBeNull()
  })

  it('stays quiet when the Gateway asks for no notice', async () => {
    fail(await sendAndStart('Hi'), { errorMessage: 'internal', suppressErrorNotice: true })
    await until(() => state().run === null)
    expect(state().problem).toBeNull()
  })

  it.each([
    ['No model', undefined, 'run-failed'],
    ['You exceeded your current quota', { provider: 'openai', failoverReason: 'billing' }, 'provider-credit'],
  ])('does not repeat a reason that history already shows (%s)', async (text, cause, reason) => {
    const runId = await sendAndStart('Hi')
    transcript.push({ role: 'custom', customType: 'run-failed-before-reply', content: '', openclawRunError: { runId, summary: text, cause }, __openclaw: { id: 'f', seq: 3 } })
    fail(runId, { errorMessage: text, errorDetail: cause })
    await until(() => state().rows.at(-1)?.kind === 'failure')
    expect(state().problem).toBeNull()
    expect(state().rows.at(-1)).toMatchObject({ kind: 'failure', reason, text })
  })
})

describe('the conversation', () => {
  it('opens another one and leaves the first behind', async () => {
    transcript = [assistantRow('x', 'Old chat')]
    chat.open('agent:main:other')
    expect(state()).toMatchObject({ sessionKey: 'agent:main:other', rows: [], loaded: false })
    await until(() => state().loaded)
    expect(said()).toEqual(['assistant: Old chat'])
    expect(gateway.calls('sessions.messages.unsubscribe')).toEqual([{ key: KEY }])
  })

  it('goes back to the main one when the open one is deleted', async () => {
    chat.open('agent:main:other')
    await until(() => state().loaded)
    chat.forget('agent:main:third')
    expect(state().sessionKey).toBe('agent:main:other')
    chat.forget('agent:main:other')
    expect(state().sessionKey).toBe(KEY)
  })

  it('shows older messages on request', async () => {
    transcript = Array.from({ length: 150 }, (_, i) => assistantRow(`m${i}`, `line ${i}`))
    await chat.showOlder()
    expect(state().rows).toHaveLength(150)
    expect(state().hasOlder).toBe(false)
  })

  it('refreshes when something is added from elsewhere', async () => {
    transcript.push(assistantRow('cron', 'Reminder: call Sam'))
    gateway.event('session.message', { sessionKey: KEY, messageId: 'cron', messageSeq: 1 })
    await until(() => said().length === 1)
  })
})

describe('choosing a model for this conversation', () => {
  let patches: any[]
  let model: object
  beforeEach(() => {
    patches = []
    model = {}
    gateway
      .on('sessions.patch', (params) => {
        patches.push(params)
        model = params.model ? { modelProvider: 'xai', model: 'grok-4.7', modelOverrideSource: 'user' } : {}
        return { ok: true }
      })
      .on('chat.history', ({ sessionKey }) => ({ sessionKey, messages: [], sessionInfo: { key: sessionKey, ...active, ...model } }))
  })

  it('asks the Gateway and shows what it says', async () => {
    await chat.setModel('xai/grok-4.7')
    expect(patches).toEqual([{ key: KEY, model: 'xai/grok-4.7' }])
    await until(() => state().conversation?.model === 'xai/grok-4.7')
    expect(state().conversation?.hasOwnModel).toBe(true)
  })

  it('can go back to the usual one', async () => {
    await chat.setModel(null)
    expect(patches).toEqual([{ key: KEY, model: null }])
  })

  it('shows the pick at once, and a message sent right after it waits for the new model', async () => {
    const order: string[] = []
    let apply = () => {}
    gateway
      .on('sessions.patch', async () => {
        await new Promise<void>((resolve) => (apply = resolve))
        order.push('model')
        model = { modelProvider: 'xai', model: 'grok-4.7', modelOverrideSource: 'user' }
        return { ok: true }
      })
      .on('chat.send', () => {
        order.push('message')
        return {}
      })
    const change = chat.setModel('xai/grok-4.7')
    expect(state().conversation).toMatchObject({ model: 'xai/grok-4.7', hasOwnModel: true })
    const sent = chat.send({ text: 'Hello' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    apply()
    await Promise.all([change, sent])
    expect(order).toEqual(['model', 'message'])
  })

  it('shows the model in use again when the Gateway refuses the pick', async () => {
    gateway.on('sessions.patch', () => {
      throw new FakeRpcError({ code: 'INVALID_REQUEST', message: 'model not allowed' })
    })
    await chat.setModel('xai/grok-4.7')
    expect(state().conversation?.hasOwnModel).toBe(false)
  })

  it('says so when the Gateway refuses it', async () => {
    gateway.on('sessions.patch', () => {
      throw new FakeRpcError({ code: 'INVALID_REQUEST', message: 'model not allowed: xai/grok-4.7' })
    })
    await chat.setModel('xai/grok-4.7')
    expect(state().problem).toEqual({ kind: 'model-refused', text: 'model not allowed: xai/grok-4.7' })
  })
})
