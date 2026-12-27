import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

// ConfigManager takes every path from app.getPath('home').
let home: string
vi.mock('electron', () => ({
  app: { getPath: vi.fn((name: string) => (name === 'home' ? home : path.join(home, name))) },
}))

import type { AppProviderConfig } from '../../shared/appConfig'
import { ConfigManager } from './config-manager'
import { Logger } from './logger'

describe('the model the user chose', () => {
  let configPath: string
  let mgr: ConfigManager

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'model-choice-'))
    fs.mkdirSync(path.join(home, '.openclaw'))
    configPath = path.join(home, '.openclaw', 'openclaw.json')
    mgr = new ConfigManager(new Logger())
    mgr.setCommandExecutor({ executeCommand: async () => '' })
  })
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }))

  const write = (config: object) => fs.writeFileSync(configPath, JSON.stringify(config))
  const read = () => JSON.parse(fs.readFileSync(configPath, 'utf8'))
  const defaultModel = () => read().agents.defaults.model.primary
  const custom = { baseUrl: 'https://llm.example/v1', api: 'openai-completions', apiKey: 'k', models: [{ id: 'big' }, { id: 'small' }] }
  const own = (provider: string, model: string): AppProviderConfig =>
    ({ aiProvider: 'byok', byok: { provider, model, apiKeys: { [provider]: 'key' } } }) as AppProviderConfig
  const local = (model: string): AppProviderConfig => ({ aiProvider: 'local', local: { model } })

  describe('is saved exactly as chosen', () => {
    it.each([
      ['openrouter', 'openai/gpt-5.5'],
      ['openrouter', 'auto'],
      ['openai', 'gpt-6-sol'],
      ['google', 'gemini-4-hydrogen'],
      ['google', 'gemini-flash-latest'],
      ['venice', 'some-new-model'],
    ])('own key: %s / %s', async (provider, model) => {
      for (const providers of [{}, { custom }]) {
        write({ models: { providers } })
        await mgr.applyProviderToOpenClaw(own(provider, model))
        expect(defaultModel()).toBe(`${provider}/${model}`)
      }
    })

    it.each(['gpt-oss:20b', 'olmo2:7b', 'qwen3:8b'])('on this computer after another provider: %s', async (model) => {
      write({ agents: { defaults: { model: { primary: 'custom/small' } } }, models: { providers: { custom } } })
      await mgr.applyProviderToOpenClaw(local(model))
      expect(defaultModel()).toBe(`ollama/${model}`)
    })

    it('keeps the backup models', async () => {
      write({ agents: { defaults: { model: { primary: 'google/gemini-3.8-flash', fallbacks: ['ollama/qwen3:8b'] } } } })
      await mgr.applyProviderToOpenClaw(own('google', 'gemini-4-carbon'))
      expect(read().agents.defaults.model).toEqual({ primary: 'google/gemini-4-carbon', fallbacks: ['ollama/qwen3:8b'] })
    })
  })

  describe('for one agent', () => {
    const roster = {
      main: { model: { primary: 'google/gemini-3.8-flash' } },
      writer: { model: 'ollama/qwen3:8b' },
      inherits: {},
    }
    const start = (providers = {}) =>
      write({ agents: { defaults: { model: { primary: 'google/gemini-3.8-flash' } }, entries: roster }, models: { providers } })

    it('survives a start of the app', async () => {
      await mgr.saveAppConfig(own('google', 'gemini-3.8-flash'))
      start({ google: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', apiKey: 'key', models: [] } })
      await mgr.reconcileActiveProvider()
      expect(read().agents.entries).toEqual(roster)
    })

    it('survives a new default from the same provider', async () => {
      start()
      await mgr.applyProviderToOpenClaw(own('google', 'gemini-4-carbon'))
      expect(read().agents.entries).toEqual(roster)
    })

    it('changes only for agents on the provider the user leaves', async () => {
      start()
      await mgr.applyProviderToOpenClaw(own('openrouter', 'auto'))
      expect(read().agents.entries).toEqual({
        main: {},
        writer: { model: 'ollama/qwen3:8b' },
        inherits: {},
      })
    })

    it('keeps its own backup models when it follows the default', async () => {
      write({ agents: {
        defaults: { model: { primary: 'google/gemini-3.8-flash' } },
        entries: { main: { model: { primary: 'google/gemini-4-carbon', fallbacks: ['ollama/qwen3:8b'] } } },
      } })
      await mgr.applyProviderToOpenClaw(own('openrouter', 'auto'))
      expect(read().agents.entries.main).toEqual({ model: { fallbacks: ['ollama/qwen3:8b'] } })
    })
  })

  describe('from an account the user signed in to', () => {
    const ref = 'openai/gpt-6-astra@openai:setup-1'
    const account: AppProviderConfig = { aiProvider: 'account', account: { signIn: 'openai-token-sharing', name: 'ChatGPT', model: ref } }

    it('becomes the default, with its sign-in, and the assistants follow', async () => {
      write({
        agents: {
          defaults: { model: { primary: 'custom/big' } },
          // OpenClaw changes the assistant it tested the sign-in with.
          entries: { main: { model: { primary: ref } }, helper: { model: 'custom/small' }, writer: { model: 'ollama/qwen3:8b' } },
        },
        models: { providers: { custom } },
      })
      await mgr.applyProviderToOpenClaw(account)
      expect(defaultModel()).toBe(ref)
      expect(read().agents.entries).toEqual({ main: { model: { primary: ref } }, helper: {}, writer: { model: 'ollama/qwen3:8b' } })
      expect(read().models.providers).toEqual({ custom })
    })

    it('stays at a start of the app', async () => {
      await mgr.saveAppConfig(account)
      const config = { agents: { defaults: { model: ref } } }
      write(config)
      await mgr.reconcileActiveProvider()
      // The sign-in does not cover searching memory by meaning.
      expect(read()).toEqual({ ...config, memory: { search: { provider: 'none' } } })
    })

    it('gives way to an own key for the same provider', async () => {
      write({
        auth: { profiles: { 'openai:setup-1': { provider: 'openai', mode: 'oauth' } } },
        agents: { defaults: { model: ref }, entries: { main: { model: ref }, writer: { model: 'openai/gpt-6-luna' } } },
      })
      await mgr.applyProviderToOpenClaw(own('openai', 'gpt-6.2-sol'))
      expect(defaultModel()).toBe('openai/gpt-6.2-sol@openai:default')
      expect(read().agents.entries).toEqual({ main: {}, writer: { model: 'openai/gpt-6-luna' } })
    })
  })

  describe('and its backup', () => {
    const choose = (backupModel?: string) => mgr.applyProviderToOpenClaw({ ...own('google', 'gemini-3.8-flash'), backupModel })
    const model = () => read().agents.defaults.model
    beforeEach(() => write({ agents: { defaults: { model: { primary: 'google/gemini-3.8-flash', fallbacks: ['ollama/a', 'ollama/b'] } } } }))

    it('is set', async () => {
      await choose('custom/small')
      expect(model()).toEqual({ primary: 'google/gemini-3.8-flash', fallbacks: ['custom/small'] })
    })

    it('is removed', async () => {
      await choose('')
      expect(model()).toEqual({ primary: 'google/gemini-3.8-flash', fallbacks: [] })
    })

    it('stays as it was set elsewhere while nobody chose one here', async () => {
      await choose(undefined)
      expect(model().fallbacks).toEqual(['ollama/a', 'ollama/b'])
    })

    it('is never the model it should stand in for', async () => {
      await choose('google/gemini-3.8-flash')
      expect(model().fallbacks).toEqual([])
    })
  })

  describe('when the user presses Save', () => {
    let commands: string[][]
    beforeEach(() => {
      commands = []
      mgr.setCommandExecutor({ executeCommand: async (args: string[]) => { commands.push(args); return '' } } as any)
      write({})
    })

    it('goes into the settings of the app and of OpenClaw', async () => {
      await mgr.chooseAI(own('xai', 'grok-4.7'))
      expect((await mgr.getAppConfig()).byok.provider).toBe('xai')
      expect(defaultModel()).toBe('xai/grok-4.7')
      expect(read().models.providers.xai).toEqual({ baseUrl: 'https://api.x.ai/v1', api: 'openai-responses', apiKey: 'key', models: [] })
      expect(commands).toEqual([expect.arrayContaining(['paste-api-key', 'xai:default'])])
    })

    it('does not store the key again when the running assistant already has it', async () => {
      await mgr.chooseAI(own('openai', 'gpt-6.2-sol'), { keyStored: true })
      expect(commands).toEqual([])
      expect(read().models.providers.openai.apiKey).toBe('key')
    })
  })

  describe('taking a choice back', () => {
    it('restores exactly what was there, also for agents with a model of their own', async () => {
      const app = own('openai', 'gpt-6-luna')
      await mgr.saveAppConfig(app)
      const config = {
        agents: {
          defaults: { model: { primary: 'openai/gpt-6-luna', fallbacks: ['ollama/qwen3:8b'] } },
          entries: { main: {}, writer: { model: 'openai/gpt-6.1-terra' }, other: { model: { primary: 'xai/grok-4.3' } } },
        },
        models: { providers: { openai: { baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-old', models: [] } } },
      }
      write(config)
      await mgr.chooseAI({ ...own('google', 'gemini-4-neon'), backupModel: '' }, { keyStored: true })
      expect(read().agents.entries.writer).toEqual({})

      await mgr.undoChooseAI()
      expect(read()).toEqual(config)
      expect(await mgr.getAppConfig()).toMatchObject(app)
    })

    it('leaves a new install without an AI', async () => {
      write({ agents: { defaults: {}, entries: { main: {} } } })
      await mgr.chooseAI(own('openai', 'gpt-6.2-sol'), { keyStored: true })
      await mgr.undoChooseAI()
      expect(read()).toEqual({ agents: { defaults: {}, entries: { main: {} } } })
      expect((await mgr.getAppConfig()).aiProvider).toBeUndefined()
    })

    it('keeps what was changed in the meantime', async () => {
      write({ agents: { defaults: {} }, gateway: { port: 1 } })
      await mgr.chooseAI(own('openai', 'gpt-6.2-sol'), { keyStored: true })
      await mgr.mutateConfig((config) => {
        config.gateway.port = 2
      })
      await mgr.undoChooseAI()
      expect(read().gateway.port).toBe(2)
    })

    it('happens by itself when the choice could not be saved completely', async () => {
      const app = own('google', 'gemini-4-neon')
      await mgr.saveAppConfig(app)
      const config = { agents: { defaults: { model: { primary: 'google/gemini-4-neon' } } } }
      write(config)
      mgr.setCommandExecutor({ executeCommand: async () => Promise.reject(new Error('no space left')) })
      await expect(mgr.chooseAI(own('openai', 'gpt-6.2-sol'))).rejects.toThrow('no space left')
      expect(read()).toEqual(config)
      expect(await mgr.getAppConfig()).toMatchObject(app)
    })

    it('happens once', async () => {
      await mgr.saveAppConfig(own('openai', 'gpt-6-luna'))
      write({ agents: { defaults: { model: 'openai/gpt-6-luna' } } })
      await mgr.chooseAI(own('google', 'gemini-4-neon'), { keyStored: true })
      await mgr.undoChooseAI()
      await mgr.mutateConfig((config) => {
        config.agents.defaults.model = { primary: 'xai/grok-4.3' }
      })
      await mgr.undoChooseAI()
      expect(defaultModel()).toBe('xai/grok-4.3')
    })
  })

  describe('at the start of the app', () => {
    it('leaves a default the user set outside the app', async () => {
      await mgr.saveAppConfig(own('google', 'gemini-3.8-flash'))
      const config = {
        agents: { defaults: { model: { primary: 'openai/gpt-6.2-sol' } } },
        models: { providers: { openai: { baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-own', models: [] } } },
      }
      write(config)
      await mgr.reconcileActiveProvider()
      expect(read()).toEqual(config)
    })

    it.each([
      [own('openrouter', 'openai/gpt-5.5'), 'openai/gpt-5.5-pro', 'openrouter/openai/gpt-5.5'],
      [own('openrouter', 'openai/gpt-5.4-mini'), 'openrouter/anthropic/claude-opus-4.8', 'openrouter/openai/gpt-5.4-mini'],
      [local('gpt-oss:20b'), 'openai/gpt-5.5-pro', 'ollama/gpt-oss:20b'],
    ])('gives back a model an earlier version had replaced (%#), and says so', async (choice, replaced, chosen) => {
      await mgr.saveAppConfig(choice)
      write({
        agents: { defaults: { model: { primary: replaced } }, entries: { main: { model: { primary: replaced } }, other: { model: 'google/gemini-4-carbon' } } },
        models: { providers: { custom } },
      })
      await mgr.reconcileActiveProvider()
      expect(defaultModel()).toBe(chosen)
      expect(read().agents.entries.main).toEqual({})
      expect(read().agents.entries.other.model).toBe('google/gemini-4-carbon')
      expect(mgr.getNotices()).toEqual([{ id: 'modelRestored', params: { chosen, replaced } }])
    })

    it('removes the runtime older versions tied to every agent, once', async () => {
      await mgr.saveAppConfig(own('openai', 'gpt-6.2-sol'))
      // As older versions left it.
      const appConfigPath = path.join(home, '.config', 'openclaw-desktop', 'app-config.json')
      fs.writeFileSync(appConfigPath, JSON.stringify(own('openai', 'gpt-6.2-sol')))
      const pin = (id: string) => ({ agentRuntime: { id } })
      write({
        agents: {
          defaults: { model: { primary: 'openai/gpt-6.2-sol' } },
          entries: {
            main: { models: { 'openai/gpt-6.2-sol': pin('codex') } },
            local: { model: 'ollama/gpt-oss:20b', models: { 'ollama/gpt-oss:20b': pin('codex') } },
            other: { model: 'google/gemini-3.8-flash', models: { 'google/gemini-3.8-flash': { ...pin('pi'), alias: 'flash' } } },
            // Codex refused to run with this agent's command rules, so this one was not automatic.
            strict: { models: { 'openai/gpt-6.2-sol': pin('pi') } },
            cli: { models: { 'anthropic/claude-opus-5': pin('claude-cli') } },
          },
        },
        models: { providers: { openai: { baseUrl: 'https://api.openai.com/v1', apiKey: 'key', models: [] } } },
      })
      await mgr.reconcileActiveProvider()
      const { entries } = read().agents
      expect(entries).toEqual({
        main: {},
        local: { model: 'ollama/gpt-oss:20b' },
        other: { model: 'google/gemini-3.8-flash', models: { 'google/gemini-3.8-flash': { alias: 'flash' } } },
        strict: { models: { 'openai/gpt-6.2-sol': pin('pi') } },
        cli: { models: { 'anthropic/claude-opus-5': pin('claude-cli') } },
      })

      // A runtime the user sets from now on stays, also after a save on the Provider page.
      const config = read()
      config.agents.entries.main.models = { 'openai/gpt-6.2-sol': pin('codex') }
      write(config)
      await mgr.saveAppConfig(own('openai', 'gpt-6.2-sol'))
      await mgr.reconcileActiveProvider()
      expect(read().agents.entries.main.models).toEqual({ 'openai/gpt-6.2-sol': pin('codex') })
    })

    it('keeps the runtime an agent already had when the app is new on this computer', async () => {
      const entries = { main: { models: { 'openai/gpt-6.2-sol': { agentRuntime: { id: 'codex' } } } } }
      write({ agents: { entries } })
      await mgr.reconcileActiveProvider()
      await mgr.saveAppConfig(own('openai', 'gpt-6.2-sol'))
      await mgr.reconcileActiveProvider()
      expect(read().agents.entries).toEqual(entries)
    })

    describe('with a model the provider no longer has', () => {
      const openai = { baseUrl: 'https://api.openai.com/v1', apiKey: 'key', models: [] }
      const agents = {
        defaults: { model: { primary: 'openai/o4-mini', fallbacks: ['google/gemini-3.8-flash', 'openai/o4-mini'] } },
        entries: { main: { model: 'openai/o4-mini' }, other: { model: { primary: 'openrouter/openai/o4-mini' } } },
      }

      it('moves to its successor and says so once', async () => {
        await mgr.saveAppConfig(own('openai', 'o4-mini'))
        write({ agents, models: { providers: { openai } } })
        await mgr.reconcileActiveProvider()
        expect(read().agents).toEqual({
          defaults: { model: { primary: 'openai/gpt-6.1-terra', fallbacks: ['google/gemini-3.8-flash', 'openai/gpt-6.1-terra'] } },
          entries: { main: { model: 'openai/gpt-6.1-terra' }, other: { model: { primary: 'openrouter/openai/o4-mini' } } },
        })
        expect((await mgr.getAppConfig()).byok.model).toBe('gpt-6.1-terra')
        const notice = { id: 'modelRetired', params: { retired: 'openai/o4-mini', successor: 'openai/gpt-6.1-terra' } }
        expect(mgr.getNotices()).toEqual([notice])
        await mgr.reconcileActiveProvider()
        expect(mgr.getNotices()).toEqual([notice])
      })

      it('keeps a model that OpenRouter now lists under another name', async () => {
        await mgr.saveAppConfig(own('openrouter', 'google/gemini-3.1-pro'))
        write({ agents: { defaults: { model: { primary: 'openrouter/google/gemini-3.1-pro' } } } })
        await mgr.reconcileActiveProvider()
        expect(read().agents.defaults.model.primary).toBe('openrouter/google/gemini-3.1-pro-preview')
        expect((await mgr.getAppConfig()).byok.model).toBe('google/gemini-3.1-pro-preview')
      })

      it('does not come back with a saved choice that is not in use', async () => {
        await mgr.saveAppConfig({ ...own('openai', 'o4-mini'), ...local('qwen3:8b'), backupModel: 'openai/o4-mini' })
        const model = { primary: 'ollama/qwen3:8b', fallbacks: ['openai/o4-mini'] }
        write({ agents: { defaults: { model } }, models: { providers: { openai } } })
        await mgr.reconcileActiveProvider()
        expect(read().agents.defaults.model.fallbacks).toEqual(['openai/gpt-6.1-terra'])
        expect(await mgr.getAppConfig()).toMatchObject({
          aiProvider: 'local',
          byok: { provider: 'openai', model: 'gpt-6.1-terra' },
          local: { model: 'qwen3:8b' },
          backupModel: 'openai/gpt-6.1-terra',
        })
      })

      it('stays when the user reaches it through a server of their own', async () => {
        const config = { agents, models: { providers: { openai: { ...openai, baseUrl: 'https://proxy.example/v1' } } } }
        write(config)
        await mgr.reconcileActiveProvider()
        expect(read()).toEqual(config)
        expect(mgr.getNotices()).toEqual([])
      })
    })

    it('keeps an older model that still works', async () => {
      await mgr.saveAppConfig(own('openai', 'gpt-5.5'))
      const agents = { defaults: { model: { primary: 'openai/gpt-5.5' } } }
      write({ agents, models: { providers: { openai: { baseUrl: 'https://api.openai.com/v1', apiKey: 'key', models: [] } } } })
      await mgr.reconcileActiveProvider()
      expect(read().agents).toEqual(agents)
    })

    it('does not touch the same model when the user chose it', async () => {
      await mgr.saveAppConfig(own('openai', 'gpt-5.5-pro'))
      write({ agents: { defaults: { model: { primary: 'openai/gpt-5.5-pro' } } } })
      await mgr.reconcileActiveProvider()
      expect(defaultModel()).toBe('openai/gpt-5.5-pro')
      expect(mgr.getNotices()).toEqual([])
    })
  })
})
