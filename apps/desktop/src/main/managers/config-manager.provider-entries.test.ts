import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

// ConfigManager takes every path from app.getPath('home').
let home: string
vi.mock('electron', () => ({
  app: { getPath: vi.fn((name: string) => (name === 'home' ? home : path.join(home, name))) },
  BrowserWindow: class {},
}))

import { ChannelManager } from '../channel-manager'
import type { AppProviderConfig } from '../../shared/appConfig'
import { ConfigManager } from './config-manager'
import { Logger } from './logger'
import { BYOK_PROVIDER_MODELS, VENICE_MODELS } from '../../shared/providerModels'

const NATIVE_OLLAMA = { baseUrl: 'http://127.0.0.1:11434', api: 'ollama', apiKey: 'ollama-local', models: [] }
const oldRow = (id: string, extra = {}) => ({
  id,
  name: id,
  reasoning: false,
  input: ['text'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 32768,
  maxTokens: 4096,
  ...extra,
})

describe('provider settings', () => {
  let configPath: string
  let mgr: ConfigManager

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-entries-'))
    fs.mkdirSync(path.join(home, '.openclaw'))
    configPath = path.join(home, '.openclaw', 'openclaw.json')
    mgr = new ConfigManager(new Logger())
    mgr.setCommandExecutor({ executeCommand: async () => '' })
  })
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }))

  const write = (config: object) => fs.writeFileSync(configPath, JSON.stringify(config))
  const read = () => JSON.parse(fs.readFileSync(configPath, 'utf8'))
  const providers = () => read().models.providers

  describe('for models on this computer', () => {
    const local = (model: string): AppProviderConfig => ({ aiProvider: 'local', local: { model } })

    it("uses Ollama's own connection, which can set the context size", async () => {
      write({})
      await mgr.applyProviderToOpenClaw(local('qwen3:8b'))
      expect(providers().ollama).toEqual(NATIVE_OLLAMA)
      expect(read().agents.defaults.model.primary).toBe('ollama/qwen3:8b')
    })

    it.each([
      ['the Provider page', { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: 'ollama-local', api: 'openai-responses', models: [oldRow('qwen3:8b')] }],
      ['the Models page', { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: 'ollama-local', models: [{ id: 'qwen3:8b', name: 'Qwen3:8b' }] }],
    ])('moves what %s used to write to it at the next start', async (_, old) => {
      write({ agents: { defaults: { model: { primary: 'google/gemini-3.8-flash', fallbacks: ['ollama/qwen3:8b'] } } }, models: { providers: { ollama: old } } })
      await mgr.reconcileActiveProvider()
      expect(providers().ollama).toEqual(NATIVE_OLLAMA)
      const once = fs.readFileSync(configPath, 'utf8')
      await mgr.reconcileActiveProvider()
      expect(fs.readFileSync(configPath, 'utf8')).toBe(once)
    })

    it('leaves an Ollama setup of the user alone', async () => {
      for (const own of [
        { baseUrl: 'http://192.168.1.20:11434', api: 'ollama', models: [] },
        { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: 'ollama-local', api: 'openai-completions', models: [oldRow('qwen3:8b')] },
        { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: 'ollama-local', models: [oldRow('qwen3:8b', { contextWindow: 131072, params: { num_ctx: 131072 } })] },
      ]) {
        write({ models: { providers: { ollama: own } } })
        await mgr.reconcileActiveProvider()
        expect(providers().ollama).toEqual(own)
        await mgr.applyProviderToOpenClaw(local('qwen3:8b'))
        expect(providers().ollama).toEqual(own)
      }
    })

    it('can be used by one agent while the others stay on their provider', async () => {
      write({
        agents: { defaults: { model: { primary: 'google/gemini-3.8-flash', fallbacks: ['google/gemini-4-carbon'] } }, entries: { writer: {} } },
      })
      const channels = new ChannelManager(configPath, mgr, {} as any)
      expect(await channels.updateAgent('writer', { model: 'ollama/qwen3:8b', fallbacks: [] })).toMatchObject({ success: true })
      expect(read().agents.defaults.model).toEqual({ primary: 'google/gemini-3.8-flash', fallbacks: ['google/gemini-4-carbon'] })
      expect(read().agents.entries.writer.model).toEqual({ primary: 'ollama/qwen3:8b', fallbacks: [] })
      expect(providers().ollama).toEqual(NATIVE_OLLAMA)
    })

    it('can be the backup of an agent', async () => {
      write({ agents: { entries: { writer: { model: 'google/gemini-3.8-flash' } } } })
      const channels = new ChannelManager(configPath, mgr, {} as any)
      await channels.updateAgent('writer', { model: 'google/gemini-3.8-flash', fallbacks: ['ollama/qwen3:8b'] })
      expect(read().agents.entries.writer.model).toEqual({ primary: 'google/gemini-3.8-flash', fallbacks: ['ollama/qwen3:8b'] })
      expect(providers().ollama).toEqual(NATIVE_OLLAMA)
    })
  })

  describe('for an own key', () => {
    const CONNECTIONS = {
      google: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', api: 'google-generative-ai' },
      openai: { baseUrl: 'https://api.openai.com/v1', api: 'openai-responses' },
      venice: { baseUrl: 'https://api.venice.ai/api/v1', api: 'openai-completions' },
      openrouter: { baseUrl: 'https://openrouter.ai/api/v1', api: 'openai-completions' },
    }
    const own = (provider: string, model: string, key: string | undefined = 'new-key') =>
      ({ aiProvider: 'byok', byok: { provider, model, apiKeys: { [provider]: key } } }) as AppProviderConfig

    describe.each(Object.entries(CONNECTIONS))('%s', (provider, connection) => {
      const old = {
        baseUrl: connection.baseUrl,
        api: provider === 'google' ? connection.api : 'openai-responses',
        apiKey: 'old-key',
        models: [oldRow('some-model'), oldRow('another/model')],
        ...(provider === 'google' ? { headers: { 'X-goog-api-key': 'old-key' } } : {}),
      }

      // OpenClaw's Venice plugin is not part of our build, so nobody else knows its models.
      const ours = provider === 'venice' ? VENICE_MODELS : []

      it("uses the provider's own connection and leaves the models to the Gateway if it knows them", async () => {
        write({})
        await mgr.applyProviderToOpenClaw(own(provider, 'some-model'))
        expect(providers()[provider]).toEqual({ ...connection, apiKey: 'new-key', models: ours })
      })

      it('updates what older versions wrote, at the next start and without a chosen provider', async () => {
        const models = [oldRow(BYOK_PROVIDER_MODELS[provider].models[0].id)]
        write({ models: { providers: { [provider]: { ...old, models } } } })
        await mgr.reconcileActiveProvider()
        expect(providers()[provider]).toEqual({ ...connection, apiKey: 'old-key', models: ours })
      })

      it('changes only the key of an entry the user wrote', async () => {
        const mine = { baseUrl: 'https://proxy.example/v1', api: 'openai-completions', headers: { 'X-Team': 'a' }, models: [oldRow('my-model')] }
        write({ models: { providers: { [provider]: { ...mine, apiKey: 'old-key' } } } })
        await mgr.reconcileActiveProvider()
        expect(providers()[provider]).toEqual({ ...mine, apiKey: 'old-key' })
        await mgr.applyProviderToOpenClaw(own(provider, 'my-model'))
        expect(providers()[provider]).toEqual({ ...mine, apiKey: 'new-key' })
      })
    })

    it('keeps models the user added next to ours', async () => {
      const mine = { id: 'my-model', name: 'Mine', contextWindow: 64000 }
      write({ models: { providers: { openrouter: { baseUrl: CONNECTIONS.openrouter.baseUrl, api: 'openai-responses', apiKey: 'k', models: [oldRow('x-ai/grok-4'), mine] } } } })
      await mgr.reconcileActiveProvider()
      expect(providers().openrouter).toEqual({ ...CONNECTIONS.openrouter, apiKey: 'k', models: [mine] })
    })

    it('keeps what is known about a Venice model that is no longer in our list', async () => {
      const mine = { id: 'my-model', name: 'Mine', contextWindow: 64000 }
      const models = [oldRow('zai-org-glm-5'), oldRow(VENICE_MODELS[0].id), mine]
      write({ models: { providers: { venice: { baseUrl: CONNECTIONS.venice.baseUrl, api: 'openai-responses', apiKey: 'k', models } } } })
      await mgr.reconcileActiveProvider()
      const expected = { ...CONNECTIONS.venice, apiKey: 'k', models: [oldRow('zai-org-glm-5'), mine, ...VENICE_MODELS] }
      expect(providers().venice).toEqual(expected)
      await mgr.reconcileActiveProvider()
      expect(providers().venice).toEqual(expected)
    })

    it('keeps a key that is stored elsewhere when none is typed in', async () => {
      const apiKey = { source: 'env', provider: 'default', id: 'OPENROUTER_API_KEY' }
      write({ models: { providers: { openrouter: { apiKey } } } })
      await mgr.applyProviderToOpenClaw(own('openrouter', 'auto', ''))
      expect(providers().openrouter).toEqual({ apiKey })
    })
  })
})
