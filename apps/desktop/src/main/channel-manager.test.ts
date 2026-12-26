import { describe, expect, it, vi } from 'vitest'
import { ChannelManager } from './channel-manager'

function managerFor(config: any, cli: any = {}) {
  const configManager: any = {
    loadConfig: async () => structuredClone(config),
    mutateConfig: async (mutate: (config: any) => unknown) => (await mutate(config)) !== false,
  }
  return new ChannelManager('/nowhere/openclaw.json', configManager, cli)
}

describe('changing the model of an agent', () => {
  it('works when the saved models use the short form', async () => {
    const config: any = { agents: { defaults: { model: 'openai/a' }, entries: { helper: { model: 'google/x' } } } }
    const manager = managerFor(config)
    expect(await manager.updateAgent('helper', { model: 'google/y', fallbacks: ['google/z'] })).toEqual({
      success: true,
      prevModel: 'google/x',
    })
    expect(config.agents.entries.helper.model).toEqual({ primary: 'google/y', fallbacks: ['google/z'] })
    expect(config.agents.defaults.model).toBe('openai/a')
  })

  it('goes back to the usual model, and to its backups', async () => {
    const config: any = {
      agents: { defaults: { model: { primary: 'openai/a', fallbacks: ['openai/b'] } }, entries: { helper: { model: { primary: 'google/x', fallbacks: [] } } } },
    }
    await managerFor(config).updateAgent('helper', { model: '' })
    expect(config.agents.entries.helper).toEqual({})
    expect(config.agents.defaults.model).toEqual({ primary: 'openai/a', fallbacks: ['openai/b'] })
  })

  it('gives a new agent no model of its own unless one was chosen', async () => {
    const config: any = { agents: { defaults: { model: 'openai/a' }, entries: { helper: {} } } }
    await managerFor(config).updateAgent('helper', { model: '', fallbacks: [] })
    expect(config.agents.entries.helper).toEqual({})
    await managerFor(config).updateAgent('helper', { model: '', fallbacks: ['google/z'] })
    expect(config.agents.entries.helper.model).toEqual({ fallbacks: ['google/z'] })
  })

  it('keeps the settings that another part of the app saves at the same time', async () => {
    const config: any = { agents: { defaults: { model: { primary: 'openai/a' } }, entries: { helper: {} } } }
    const manager = managerFor(config)
    const update = manager.updateAgent('helper', { model: 'google/y' })
    config.channels = { telegram: { enabled: true } }
    await update
    expect(config.channels.telegram.enabled).toBe(true)
    expect(config.agents.entries.helper.model.primary).toBe('google/y')
  })
})

it('sets up WeChat with the same OpenClaw as every other command, which fits the running Gateway', async () => {
  const executeCommand = vi.fn(async (_args: string[], _timeoutMs?: number) => '{"plugins":[]}')
  const config = { plugins: { entries: { 'openclaw-weixin': { enabled: true } } } }
  await managerFor(config, { executeCommand }).wechat.updatePlugin()
  expect(executeCommand.mock.calls.map(([args]) => args.slice(0, 2).join(' '))).toEqual(['plugins list', 'plugins install'])
})
