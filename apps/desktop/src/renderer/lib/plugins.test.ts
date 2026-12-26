import { describe, it, expect, vi } from 'vitest'
import { findPluginUpdates, installOfficialPlugin, loadPlugins, removePlugin, setPluginEnabled, updatePlugin } from './plugins'

const entry = (over: object) => ({ id: 'x', name: 'X', installed: true, enabled: true, state: 'enabled', origin: 'bundled', ...over })

describe('plugins through the Gateway', () => {
  it('keeps what is on this computer apart from what OpenClaw itself offers', async () => {
    const missing = { installed: false, enabled: false, state: 'not-installed', origin: 'official' }
    const request = async () => ({
      plugins: [
        entry({ id: 'brave', name: 'Brave', description: 'Search', version: '1.2.3' }),
        entry({ id: 'voice-call', name: 'Voice Call', description: 'Calls', ...missing, install: { source: 'official', pluginId: 'voice-call' } }),
        entry({ id: 'whatsapp', name: 'WhatsApp', ...missing, install: { source: 'clawhub', packageName: '@openclaw/whatsapp' } }),
        entry({ id: 'stranger', name: 'Stranger', ...missing, origin: 'clawhub', install: { source: 'clawhub', packageName: '@who/stranger' } }),
        entry({ id: 'gone', name: 'Gone', ...missing }),
      ],
    })
    expect(await loadPlugins(request)).toEqual({
      installed: [
        { id: 'brave', name: 'Brave', description: 'Search', version: '1.2.3', enabled: true, state: 'enabled', builtIn: true, removable: false, connectsChatApp: false, error: undefined },
      ],
      official: [
        { id: 'voice-call', name: 'Voice Call', description: 'Calls' },
        { id: 'whatsapp', name: 'WhatsApp', description: '' },
      ],
    })
  })

  it('passes on why a plugin does not work', async () => {
    const request = async () => ({ plugins: [entry({ enabled: true, state: 'error', error: 'missing key', origin: 'global' })] })
    expect((await loadPlugins(request)).installed).toMatchObject([{ state: 'error', error: 'missing key', builtIn: false }])
  })

  it('switches one plugin', async () => {
    const request = vi.fn(async () => ({ ok: true }))
    await setPluginEnabled(request, 'brave', false)
    expect(request).toHaveBeenCalledWith('plugins.setEnabled', { pluginId: 'brave', enabled: false }, expect.anything())
  })

  it('installs only from the official catalog and waits for the download', async () => {
    const request = vi.fn(async (_method: string, _params: object, _options?: { timeoutMs?: number }) => ({ ok: true }))
    await installOfficialPlugin(request, 'voice-call')
    const [method, params, options] = request.mock.calls[0]
    expect(method).toBe('plugins.install')
    expect(params).toEqual({ source: 'official', pluginId: 'voice-call' })
    expect(options?.timeoutMs).toBeGreaterThan(60_000)
  })

  it('says when a change needs a restart of the assistant', async () => {
    const answering = (restartRequired: boolean) => async () => ({ ok: true, restartRequired })
    expect(await setPluginEnabled(answering(true), 'brave', false)).toEqual({ needsRestart: true })
    expect(await installOfficialPlugin(answering(false), 'voice-call')).toEqual({ needsRestart: false })
    expect(await updatePlugin(answering(true), 'voice-call')).toEqual({ needsRestart: true })
    expect(await removePlugin(answering(true), 'voice-call')).toEqual({ needsRestart: true })
  })
})

describe('plugins the user added', () => {
  const added = (over: object) =>
    entry({ id: 'voice-call', name: 'Voice Call', version: '2026.12.9', origin: 'global', removable: true, packageName: '@openclaw/voice-call', catalogId: 'cat-voice', ...over })

  /** A Gateway with these plugins, and the newest version its catalog has for each. */
  const gateway = (plugins: object[], newest: Record<string, string>) =>
    vi.fn(async (method: string, params: any): Promise<any> => {
      if (method === 'plugins.list') return { plugins }
      if (!newest[params.id]) throw new Error('ClawHub is unavailable')
      return { plugin: { catalog: { latestVersion: newest[params.id] } } }
    })

  const updates = async (plugins: object[], newest: Record<string, string>, gatewayVersion = '2026.12.21') => {
    const request = gateway(plugins, newest)
    return findPluginUpdates(request, (await loadPlugins(request)).installed, gatewayVersion)
  }

  it('can be removed, unlike what came with OpenClaw', async () => {
    const request = gateway([added({}), added({ id: 'line', channelIds: ['line'] }), entry({ id: 'brave', removable: false })], {})
    expect((await loadPlugins(request)).installed).toMatchObject([
      { id: 'voice-call', removable: true, connectsChatApp: false },
      { id: 'line', removable: true, connectsChatApp: true },
      { id: 'brave', removable: false },
    ])
  })

  it('have an update when the catalog has a newer version', async () => {
    expect(await updates([added({})], { 'cat-voice': '2026.12.21' })).toEqual(['voice-call'])
    expect(await updates([added({ version: '2026.12.21' })], { 'cat-voice': '2026.12.21' })).toEqual([])
  })

  it('have no update when only the next OpenClaw brings it', async () => {
    expect(await updates([added({ version: '2026.12.21' })], { 'cat-voice': '2026.12.26' })).toEqual([])
    expect(await updates([added({ version: '2026.12.9' })], { 'cat-voice': '2026.12.26' })).toEqual(['voice-call'])
  })

  it('are only updated when OpenClaw makes them, and what is built in never', async () => {
    const plugins = [
      added({ id: 'weixin', packageName: '@tencent-weixin/openclaw-weixin', catalogId: 'cat-voice' }),
      added({ id: 'bundled', origin: 'bundled', removable: false }),
      added({ id: 'by-hand', removable: false }),
    ]
    expect(await updates(plugins, { 'cat-voice': '2026.12.21' })).toEqual([])
  })

  it('still offers the other updates when the catalog does not answer for one', async () => {
    const plugins = [added({ id: 'gone', catalogId: 'cat-gone' }), added({})]
    expect(await updates(plugins, { 'cat-voice': '2026.12.21' })).toEqual(['voice-call'])
  })

  it('are updated from the official catalog and removed for good, with time for both', async () => {
    const request = vi.fn(async (_method: string, _params: object, _options?: { timeoutMs?: number }) => ({ ok: true }))
    await updatePlugin(request, 'voice-call')
    await removePlugin(request, 'voice-call')
    expect(request.mock.calls.map(([method, params]) => [method, params])).toEqual([
      ['plugins.install', { source: 'official', pluginId: 'voice-call', mode: 'update' }],
      ['plugins.uninstall', { pluginId: 'voice-call' }],
    ])
    for (const [, , options] of request.mock.calls) expect(options?.timeoutMs).toBeGreaterThan(60_000)
  })
})
