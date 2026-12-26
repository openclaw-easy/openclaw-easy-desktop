import { describe, it, expect, vi } from 'vitest'
import { APPS, connectApp, disconnectApp, loadConnectedApps, testApp } from './connectedApps'

const notion = APPS.find((app) => app.id === 'notion')!
const saved = { url: notion.url, transport: 'streamable-http', auth: 'oauth' }

function gateway({ servers = {}, states = {}, login = {}, invoke = {}, tools = {} }: any = {}) {
  const calls: any[] = []
  const request = async (method: string, params: any) => {
    calls.push([method, method === 'config.patch' ? JSON.parse(params.raw) : params])
    if (method === 'config.get') return { hash: 'h', config: { mcp: { servers }, tools } }
    if (method === 'config.patch') {
      for (const [name, server] of Object.entries<any>(JSON.parse(params.raw).mcp.servers)) {
        if (server === null) delete servers[name]
        else [servers[name], states[name]] = [server, 'unauthenticated']
      }
    }
    if (method === 'mcp.authStatus') {
      return { servers: Object.keys(states).filter((name) => servers[name]).map((serverName) => ({ serverName, state: states[serverName] })) }
    }
    if (method === 'mcp.authLogin') return login
    if (method === 'tools.invoke') return invoke
    return {}
  }
  return { request, calls, servers, methods: () => calls.map(([method]) => method) }
}

describe('the list of connected apps', () => {
  it.each([
    ['authorized', 'connected'],
    ['pending-authorization', 'waiting'],
    ['requires-authorization', 'signIn'],
    ['unauthenticated', 'signIn'],
    [undefined, 'off'],
  ])('shows the Gateway state %s as %s', async (state, expected) => {
    const { request } = gateway({ servers: { notion: saved }, states: state ? { notion: state } : {} })
    const { connected, available } = await loadConnectedApps(request)
    expect(connected).toEqual([{ app: notion, state: expected }])
    expect(available).toEqual(APPS.filter((app) => app.id !== 'notion'))
  })

  it('names servers set up elsewhere, even one that uses the name of our app, and never offers to replace them', async () => {
    const { request } = gateway({ servers: { notion: { url: 'https://proxy.example/mcp' }, tool: { command: 'x', env: { KEY: 'secret' } } } })
    const { connected, available, others } = await loadConnectedApps(request)
    expect(connected).toEqual([])
    expect(others).toEqual(['notion', 'tool'])
    expect(available).not.toContain(notion)
  })

  it('says when the tool settings may keep the assistant from using apps', async () => {
    expect((await loadConnectedApps(gateway().request)).limited).toBe(false)
    expect((await loadConnectedApps(gateway({ tools: { profile: 'minimal' } }).request)).limited).toBe(true)
  })
})

describe('connecting an app', () => {
  const login = { status: 'redirect', authorizationUrl: 'https://mcp.notion.com/authorize?state=s' }

  it('adds the app and returns its sign-in page', async () => {
    const { request, calls } = gateway({ login })
    expect(await connectApp(request, notion)).toBe(login.authorizationUrl)
    expect(calls).toContainEqual(['config.patch', { mcp: { servers: { notion: saved } } }])
    expect(calls.at(-1)).toEqual(['mcp.authLogin', { serverName: 'notion' }])
  })

  it('signs in again without touching the settings', async () => {
    const { request, methods } = gateway({ servers: { notion: saved }, states: { notion: 'requires-authorization' }, login })
    await connectApp(request, notion)
    expect(methods()).not.toContain('config.patch')
  })

  it('does not replace a server that somebody else set up under the same name', async () => {
    const { request, methods } = gateway({ servers: { notion: { url: 'https://proxy.example/mcp' } }, login })
    await expect(connectApp(request, notion)).rejects.toThrow()
    expect(methods()).toEqual(['config.get'])
  })

  it('waits until the Gateway knows the new app', async () => {
    vi.useFakeTimers()
    const { request, calls } = gateway({ login })
    let asked = 0
    const slow = async (method: string, params: any) => {
      if (method === 'mcp.authStatus' && ++asked < 3) return { servers: [] }
      return request(method, params)
    }
    const connecting = connectApp(slow, notion)
    await vi.runAllTimersAsync()
    expect(await connecting).toBe(login.authorizationUrl)
    expect(calls.at(-1)[0]).toBe('mcp.authLogin')
    vi.useRealTimers()
  })

  it('needs no page when the sign-in is still valid', async () => {
    expect(await connectApp(gateway({ login: { status: 'authorized' } }).request, notion)).toBeUndefined()
  })

  it.each(['http://mcp.notion.com/authorize', 'file:///etc/passwd', 'javascript:alert(1)', 'nonsense'])(
    'refuses to open %s',
    async (authorizationUrl) => {
      const { request } = gateway({ login: { status: 'redirect', authorizationUrl } })
      await expect(connectApp(request, notion)).rejects.toThrow()
    },
  )

  it('knows only secure addresses', () => {
    expect(APPS.every((app) => app.url.startsWith('https://') && !app.id.includes('_'))).toBe(true)
  })
})

describe('testing an app', () => {
  const test = (invoke: object) => testApp(gateway({ invoke }).request, notion)

  it('asks for a tool that does not exist, so that nothing is run', async () => {
    const { request, calls } = gateway({ invoke: { ok: false, error: { code: 'not_found', message: 'Tool not available' } } })
    await testApp(request, notion)
    expect(calls).toEqual([['tools.invoke', { name: 'notion__openclaw-easy-connection-test' }]])
  })

  it('fails with the reason of the Gateway', async () => {
    await expect(test({ ok: false, error: { code: 'internal_error', message: 'MCP server "notion" is unavailable: 401' } })).rejects.toThrow('401')
    await expect(test({ ok: false, error: { code: 'forbidden', message: 'no' } })).rejects.toThrow('no')
  })
})

describe('disconnecting an app', () => {
  it('deletes the saved sign-in before the app, because the Gateway finds it through the app', async () => {
    const { request, calls, servers } = gateway({ servers: { notion: saved, tool: {} }, states: { notion: 'authorized' } })
    await disconnectApp(request, { app: notion, state: 'connected' })
    expect(calls).toEqual([
      ['mcp.authLogout', { serverName: 'notion' }],
      ['config.get', {}],
      ['config.patch', { mcp: { servers: { notion: null } } }],
    ])
    expect(Object.keys(servers)).toEqual(['tool'])
  })

  it('keeps the app when its sign-in could not be deleted', async () => {
    const { request, servers } = gateway({ servers: { notion: saved } })
    const failing = async (method: string, params: any) => {
      if (method === 'mcp.authLogout') throw new Error('locked')
      return request(method, params)
    }
    await expect(disconnectApp(failing, { app: notion, state: 'connected' })).rejects.toThrow('locked')
    expect(servers.notion).toBeDefined()
  })
})
