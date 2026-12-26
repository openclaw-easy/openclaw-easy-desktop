import { describe, expect, it, vi } from 'vitest'
import { ChatAppConnector } from './chat-app-connector'

const FIELDS: Record<string, Record<string, string>> = {
  telegram: { botToken: `123456789:${'A'.repeat(35)}` },
  discord: { token: 'd'.repeat(60), serverId: '12345678901234567' },
  slack: { appToken: 'xapp-1', botToken: 'xoxb-1' },
  feishu: { domain: 'lark', appId: 'cli_1', appSecret: 'secret', name: 'Helper' },
  line: { channelAccessToken: 'token', channelSecret: 'secret' },
}
const APPS = Object.keys(FIELDS)
const ACCEPTED = { ok: true, id: '1', code: 0 }

/** What the services answer when a pasted value is wrong, and how they answer when they cannot check it. */
const REFUSALS: Array<[app: string, call: string, status: number, answer: object, fields: string[], detail: string]> = [
  ['telegram', '/getMe', 401, { ok: false, description: 'Unauthorized' }, ['botToken'], 'Unauthorized'],
  ['discord', '/users/@me', 401, { message: '401: Unauthorized' }, ['token'], '401: Unauthorized'],
  ['slack', '/auth.test', 200, { ok: false, error: 'invalid_auth' }, ['botToken'], 'invalid_auth'],
  ['slack', '/apps.connections.open', 200, { ok: false, error: 'missing_scope' }, ['appToken'], 'missing_scope'],
  ['feishu', '/tenant_access_token/internal', 200, { code: 10014, msg: 'app secret invalid' }, ['appId', 'appSecret'], 'app secret invalid'],
  ['line', '/v2/bot/info', 401, { message: 'Authentication failed.' }, ['channelAccessToken'], 'Authentication failed.'],
]

type Answer = { status: number; body?: object } | Error

function setup(channels: any = {}, answers: Record<string, Answer> = {}) {
  const store: any = { channels: structuredClone(channels) }
  const configManager = {
    loadConfig: async () => structuredClone(store),
    mutateConfig: async (mutator: (config: any) => boolean | void) => {
      const next = structuredClone(store)
      if ((await mutator(next)) === false) return false
      for (const key of Object.keys(store)) delete store[key]
      Object.assign(store, next)
      return true
    },
  }
  const fetch = vi.fn(async (url: string, _init?: RequestInit) => {
    const answer = Object.entries(answers).find(([call]) => url.endsWith(call))?.[1] ?? { status: 200, body: ACCEPTED }
    if (answer instanceof Error) throw answer
    return {
      status: answer.status,
      json: async () => {
        if (!answer.body) throw new SyntaxError('no JSON')
        return answer.body
      },
    }
  })
  return { store, fetch, connector: new ChatAppConnector(configManager as any, fetch) }
}

describe('connecting a bot', () => {
  it.each(APPS)('%s: a new bot only answers approved people', async (app) => {
    const { store, connector } = setup()
    expect(await connector.connect(app, FIELDS[app])).toEqual({ success: true, approvalRequired: true })
    expect(store.channels[app]).toMatchObject({ enabled: true, dmPolicy: 'pairing' })
    expect(store.channels[app].allowFrom).toBeUndefined()
    expect(await connector.connected()).toEqual([app])
  })

  it.each(APPS)('%s: entering new credentials for a connected bot keeps its access settings', async (app) => {
    for (const access of [
      { dmPolicy: 'open', allowFrom: ['*'] },
      { dmPolicy: 'allowlist', allowFrom: ['42'] },
    ]) {
      const { store, connector } = setup()
      await connector.connect(app, FIELDS[app])
      Object.assign(store.channels[app], access)
      expect(await connector.connect(app, FIELDS[app])).toEqual({ success: true, approvalRequired: false })
      expect(store.channels[app]).toMatchObject(access)
    }
  })

  it.each(APPS)('%s: disconnecting removes the credentials, and the next bot starts in approval mode', async (app) => {
    const { store, connector } = setup()
    await connector.connect(app, FIELDS[app])
    Object.assign(store.channels[app], { dmPolicy: 'open', allowFrom: ['*', '42'] })
    expect(await connector.disconnect(app)).toEqual({ success: true })
    const saved = JSON.stringify(store.channels[app])
    for (const [key, value] of Object.entries(FIELDS[app])) {
      if (!['serverId', 'domain', 'name'].includes(key)) expect(saved, key).not.toContain(value)
    }
    expect(await connector.connected()).toEqual([])

    expect(await connector.connect(app, FIELDS[app])).toEqual({ success: true, approvalRequired: true })
    expect(store.channels[app]).toMatchObject({ enabled: true, dmPolicy: 'pairing', allowFrom: ['42'] })
  })

  it('writes each app with the field names OpenClaw accepts', async () => {
    const { store, connector } = setup({ discord: { guilds: { '99999999999999999': { note: 'kept' } } } })
    for (const app of APPS) await connector.connect(app, FIELDS[app])
    expect(store.channels.discord.token).toBe(FIELDS.discord.token)
    expect(store.channels.discord).not.toHaveProperty('botToken')
    expect(store.channels.discord.guilds).toEqual({ '99999999999999999': { note: 'kept' }, '12345678901234567': {} })
    expect(store.channels.slack).toMatchObject({ mode: 'socket', appToken: 'xapp-1', botToken: 'xoxb-1' })
    expect(store.plugins.entries.slack.enabled).toBe(true)
    expect(store.channels.feishu.accounts.main).toEqual({
      domain: 'lark',
      appId: 'cli_1',
      appSecret: 'secret',
      name: 'Helper',
      enabled: true,
    })
  })

  it('says what is wrong with the entered values and saves nothing', async () => {
    const { store, connector } = setup()
    expect(await connector.connect('telegram', { botToken: 'nope' })).toEqual({ success: false, reason: 'invalid' })
    expect(await connector.connect('whatsapp', {})).toMatchObject({ success: false, reason: 'failed' })
    expect(store.channels).toEqual({})
  })

  it.each(REFUSALS)('%s: notices at %s that a value is wrong, and saves nothing', async (app, call, status, body, fields, detail) => {
    const { store, connector } = setup({}, { [call]: { status, body } })
    expect(await connector.connect(app, FIELDS[app])).toEqual({ success: false, reason: 'rejected', fields, detail })
    expect(store.channels).toEqual({})
  })

  it.each(REFUSALS)('%s: is still connected when %s cannot check the values', async (app, call) => {
    const outages: Answer[] = [new TypeError('fetch failed'), { status: 503 }, { status: 429, body: { ok: false, message: 'Slow down' } }]
    if (app === 'slack') outages.push({ status: 200, body: { ok: false, error: 'service_unavailable' } })
    for (const outage of outages) {
      const { store, connector } = setup({}, { [call]: outage })
      expect(await connector.connect(app, FIELDS[app])).toEqual({ success: true, approvalRequired: true, unchecked: true })
      expect(store.channels[app].enabled).toBe(true)
    }
  })

  it('asks Feishu or Lark, whichever the app belongs to, and does not wait forever', async () => {
    for (const [domain, host] of [['feishu', 'open.feishu.cn'], ['lark', 'open.larksuite.com']]) {
      const { fetch, connector } = setup()
      await connector.connect('feishu', { ...FIELDS.feishu, domain })
      const [url, init] = fetch.mock.calls[0]
      expect(new URL(url).host).toBe(host)
      expect(JSON.parse(init!.body as string)).toEqual({ app_id: 'cli_1', app_secret: 'secret' })
      expect(init!.signal).toBeInstanceOf(AbortSignal)
    }
  })
})
