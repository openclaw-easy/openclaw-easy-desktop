import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'

// Mock electron's app.getPath to point to our temp dir
let mockHome: string
vi.mock('electron', () => ({
  app: {
    getPath: vi.fn((name: string) => {
      if (name === 'home') return mockHome
      return path.join(mockHome, name)
    }),
  },
}))

import { ConfigManager } from './config-manager'
import { Logger } from './logger'

/**
 * Roster reader for assertions. Production code now writes the canonical keyed
 * map `agents.entries` (upstream retired the `agents.list` array), while these
 * fixtures still seed the legacy shape on purpose so the transitional read path
 * stays covered. Object key order preserves insertion order, so index access
 * matches the order entries were migrated in.
 */
function rosterEntries(cfg: any): any[] {
  const entries = cfg?.agents?.entries
  if (entries && typeof entries === 'object' && !Array.isArray(entries)) {
    return Object.entries(entries).map(([id, value]: any) => ({ id, ...(value as any) }))
  }
  return Array.isArray(cfg?.agents?.list) ? cfg.agents.list : []
}
const agentAt = (cfg: any, index: number): any => rosterEntries(cfg)[index]


describe('ConfigManager', () => {
  let tmpDir: string
  let configDir: string
  let configPath: string
  let logger: Logger
  let mgr: ConfigManager
  // Credential syncs shell out to `openclaw models auth paste-*`; tests
  // capture the invocation instead of spawning the CLI.
  let execCalls: Array<{ args: string[]; stdinData?: string }>

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'config-manager-test-'))
    mockHome = tmpDir
    configDir = path.join(tmpDir, '.openclaw')
    configPath = path.join(configDir, 'openclaw.json')
    fs.mkdirSync(configDir, { recursive: true })

    logger = new Logger()
    mgr = new ConfigManager(logger)
    execCalls = []
    mgr.setCommandExecutor({
      executeCommand: async (args: string[], _timeoutMs?: number, opts?: { stdinData?: string }) => {
        execCalls.push({ args, stdinData: opts?.stdinData })
        return ''
      },
    })
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  function writeConfig(config: object) {
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2))
  }

  function readConfig(): any {
    return JSON.parse(fs.readFileSync(configPath, 'utf8'))
  }

  // ── loadConfig ─────────────────────────────────────────────────────

  describe('loadConfig', () => {
    it('should return empty object when config file does not exist', async () => {
      const config = await mgr.loadConfig()
      expect(config).toEqual({})
    })

    it('should parse existing config file', async () => {
      writeConfig({ gateway: { port: 18800 } })
      const config = await mgr.loadConfig()
      expect(config.gateway.port).toBe(18800)
    })
  })

  // ── configExists ───────────────────────────────────────────────────

  describe('configExists', () => {
    it('should return false when config does not exist', async () => {
      expect(await mgr.configExists()).toBe(false)
    })

    it('should return true when config exists', async () => {
      writeConfig({})
      expect(await mgr.configExists()).toBe(true)
    })
  })

  // ── applyProviderToOpenClaw — provider/model projection into openclaw.json ──

  describe('applyProviderToOpenClaw', () => {
    it('syncs the active BYOK key into the agent auth store via paste-api-key', async () => {
      writeConfig({})
      await mgr.applyProviderToOpenClaw({
        aiProvider: 'byok',
        byok: { provider: 'google', model: 'gemini-2.5-flash', apiKeys: { google: 'AIza-test-key' } },
      } as any)
      expect(execCalls).toHaveLength(1)
      expect(execCalls[0].args).toEqual([
        'models', 'auth', '--agent', 'main',
        'paste-api-key', '--provider', 'google', '--profile-id', 'google:default',
      ])
      expect(execCalls[0].stdinData).toBe('AIza-test-key')
    })

  })

  describe('reconcileActiveProvider (startup self-heal)', () => {
    it('is a no-op when no provider is selected in app-config', async () => {
      writeConfig({ gateway: { port: 18800, mode: 'local' } })
      await mgr.reconcileActiveProvider()
      const config = readConfig()
      expect(config.gateway.port).toBe(18800)
      expect(config.models?.providers).toBeUndefined()
    })

    it('does NOT touch a healthy config (preserves user-added custom provider keys)', async () => {
      await mgr.saveAppConfig({ aiProvider: 'byok', byok: { provider: 'google', model: 'gemini-3.8-flash', apiKeys: { google: 'k' } } })
      // Already-correct projection + a custom provider the app does
      // not manage. Reconcile must skip entirely so the privacy-clear never
      // strips the custom key.
      writeConfig({
        models: {
          providers: {
            google: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', api: 'google-generative-ai', apiKey: 'k', models: [] },
            'cpa-gpt4': { baseUrl: 'https://cpa-gpt4.example/v1', apiKey: 'custom-secret', models: [{ id: 'gpt-4' }] },
          },
        },
        agents: {
          defaults: { model: { primary: 'google/gemini-3.8-flash' } },
          list: [{ id: 'main', model: { primary: 'google/gemini-3.8-flash' } }],
        },
      })

      await mgr.reconcileActiveProvider()

      const config = readConfig()
      expect(config.models.providers['cpa-gpt4'].apiKey).toBe('custom-secret')
      expect(config.models.providers.google.apiKey).toBe('k')
    })
  })

  // ── repairGatewayRejections — corruption-only repair, safe for external mode ──

  describe('repairGatewayRejections', () => {

    it('repairs the Discord and Feishu fields that stop the gateway from starting', async () => {
      writeConfig({
        channels: {
          discord: { enabled: true, botToken: 'd', dmPolicy: 'open', allowFrom: ['*'] },
          feishu: { accounts: { main: { appId: 'a', appSecret: 's', botName: 'Helper' } } },
          telegram: { botToken: 't', dmPolicy: 'open', allowFrom: ['*'] },
        },
      })
      expect(await mgr.repairGatewayRejections()).toBe(true)
      expect(readConfig().channels).toEqual({
        discord: { enabled: true, token: 'd', dmPolicy: 'pairing' },
        feishu: { accounts: { main: { appId: 'a', appSecret: 's', name: 'Helper' } } },
        telegram: { botToken: 't', dmPolicy: 'open', allowFrom: ['*'] },
      })
      expect(await mgr.repairGatewayRejections()).toBe(false)
    })

    it('at start, stops memory search requests that can never succeed and leaves the user\'s own choice', async () => {
      const agents = { defaults: { model: 'venice/venice-uncensored' } }
      writeConfig({ agents })
      await mgr.reconcileActiveProvider()
      expect(readConfig().memory.search.provider).toBe('none')

      writeConfig({ agents, memory: { search: { provider: 'local' } } })
      await mgr.reconcileActiveProvider()
      expect(readConfig().memory.search.provider).toBe('local')

      writeConfig({ agents, auth: { profiles: { 'openai:default': { provider: 'openai', mode: 'api_key' } } } })
      await mgr.reconcileActiveProvider()
      expect(readConfig()).not.toHaveProperty('memory')
    })

    it('undoes the tool settings older app versions wrote', async () => {
      writeConfig({ gateway: { port: 18789 }, tools: { profile: 'coding', allow: ['group:web'] } })
      expect(await mgr.repairGatewayRejections()).toBe(true)
      expect(readConfig()).toEqual({ gateway: { port: 18789 }, tools: { profile: 'coding' } })
      expect(await mgr.repairGatewayRejections()).toBe(false)
    })

    it('returns false and does NOT add defaults when nothing is corrupt', async () => {
      // External-mode safety: the repair must not inject agents.list,
      // gateway.mode, or any other "default" the broader validator adds.
      // External openclaw owns those — we only touch fields that crash the gateway.
      writeConfig({
        models: {
          providers: {
            custom: {
              baseUrl: 'https://example/v1',
              api: 'openai-completions',
              models: [{ id: 'gpt-4', compat: { maxTokensField: 'max_tokens' } }],
            },
          },
        },
      })
      const before = JSON.stringify(readConfig())
      const changed = await mgr.repairGatewayRejections()
      expect(changed).toBe(false)
      expect(JSON.stringify(readConfig())).toBe(before)
    })

    it('returns false on missing config without creating it', async () => {
      const changed = await mgr.repairGatewayRejections()
      expect(changed).toBe(false)
      expect(fs.existsSync(configPath)).toBe(false)
    })

    it('serializes against concurrent writeConfig (no lost-update race)', async () => {
      // Set up a config that needs repair AND fire a concurrent writeConfig.
      // The expected steady state: BOTH updates land — neither silently
      // clobbers the other. (Previously repairGatewayRejections did the
      // read outside the lock, opening a lost-update window.)
      writeConfig({
        models: {
          providers: {
            'cpa-gpt4': {
              api: 'openai-completions',
              models: [{ id: 'gpt-4', compat: { maxTokensField: '100000' } }],
            },
          },
        },
      })
      const concurrent = mgr.writeConfig({
        models: { providers: { newone: { api: 'openai-responses', apiKey: 'k' } } },
        gateway: { port: 31337 },
      })
      const repair = mgr.repairGatewayRejections()
      await Promise.all([concurrent, repair])
      const final = readConfig()
      // The concurrent write's gateway.port is preserved (not clobbered by
      // repair writing a stale snapshot).
      expect(final.gateway.port).toBe(31337)
    })
  })

  describe('isReloadedByGateway', () => {
    it.each([
      [{}, true],
      [{ gateway: { reload: { mode: 'hybrid' } } }, true],
      [{ gateway: { reload: { mode: 'off' } } }, false],
    ])('%j: %s', async (config, expected) => {
      writeConfig(config)
      expect(await mgr.isReloadedByGateway()).toBe(expected)
    })
  })

  // ── ensureGatewayConfigured ────────────────────────────────────────

  describe('ensureGatewayConfigured', () => {
    it('should create gateway config from scratch', async () => {
      writeConfig({})
      await mgr.ensureGatewayConfigured(18802)
      const config = readConfig()
      expect(config.gateway.mode).toBe('local')
      expect(config.gateway.bind).toBe('loopback')
      expect(config.gateway.port).toBe(18802)
    })

    it('should NOT override existing port', async () => {
      writeConfig({ gateway: { mode: 'local', port: 18800, bind: 'loopback' } })
      await mgr.ensureGatewayConfigured(18805)
      const config = readConfig()
      expect(config.gateway.port).toBe(18800)
    })

    it('takes back the web addresses earlier versions allowed and keeps those of the user', async () => {
      const ours = ['http://localhost:5173', 'http://localhost:5174', 'file://', 'null']
      writeConfig({ gateway: { controlUi: { allowedOrigins: [...ours, 'https://home.example'] } } })
      await mgr.ensureGatewayConfigured(18800)
      expect(readConfig().gateway.controlUi.allowedOrigins).toEqual(['https://home.example'])

      writeConfig({ gateway: { controlUi: { allowedOrigins: ours } } })
      await mgr.ensureGatewayConfigured(18800)
      expect(readConfig().gateway.controlUi).toBeUndefined()
    })

    it('gives every installation a Gateway token of its own, once', async () => {
      const tokens = new Set<string>()
      for (const token of [undefined, 'openclaw-easy-local-dev-token']) {
        writeConfig({ gateway: { auth: { mode: 'token', token, rateLimit: { maxAttempts: 5 } } } })
        await mgr.ensureGatewayConfigured(18800)
        const { auth } = readConfig().gateway
        expect(auth.token, String(token)).toMatch(/^[0-9a-f]{48}$/)
        expect(auth.rateLimit).toEqual({ maxAttempts: 5 })
        await mgr.ensureGatewayConfigured(18800)
        expect(readConfig().gateway.auth.token).toBe(auth.token)
        tokens.add(auth.token)
      }
      expect(tokens.size).toBe(2)
    })

    it('leaves a token alone that is kept outside the settings file', async () => {
      const token = { source: 'env', provider: 'default', id: 'MY_GATEWAY_TOKEN' }
      writeConfig({ gateway: { auth: { mode: 'token', token } } })
      await mgr.ensureGatewayConfigured(18800)
      expect(readConfig().gateway.auth.token).toEqual(token)
    })

    it('should NOT overwrite existing complete gateway config', async () => {
      writeConfig({
        gateway: {
          mode: 'local',
          port: 18800,
          bind: 'loopback',
          auth: { mode: 'token', token: 'my-token' },
          controlUi: {
            allowedOrigins: ['http://localhost:5173', 'http://localhost:5174', 'file://', 'null'],
          },
        },
      })
      const before = readConfig()
      await mgr.ensureGatewayConfigured(18800)
      const after = readConfig()
      expect(after.gateway.auth.token).toBe('my-token')
    })
  })

  describe('keepCodexOff', () => {
    it('switches Codex off where nothing was chosen', async () => {
      writeConfig({ plugins: { entries: { telegram: { enabled: true } } } })
      await mgr.keepCodexOff()
      expect(readConfig().plugins.entries).toEqual({ telegram: { enabled: true }, codex: { enabled: false } })
    })

    it.each([{ enabled: true }, { enabled: true, config: { sessionCatalog: { enabled: false } } }])(
      'switches off %j, which Doctor writes for every OpenAI model',
      async (codex) => {
        writeConfig({ plugins: { entries: { codex } } })
        await mgr.keepCodexOff()
        expect(readConfig().plugins.entries).toEqual({ codex: { ...codex, enabled: false } })
      },
    )

    it.each([['extensions', 'codex'], ['npm', 'projects', 'codex-1a2b', 'node_modules', '@openclaw', 'codex']])(
      'keeps it on for someone who installed the plugin in %s',
      async (...folder) => {
        fs.mkdirSync(path.join(path.dirname(configPath), ...folder), { recursive: true })
        writeConfig({ plugins: { entries: { codex: { enabled: true } } } })
        await mgr.keepCodexOff()
        expect(readConfig().plugins.entries).toEqual({ codex: { enabled: true } })
      },
    )

    it.each([{ enabled: false }, { enabled: true, config: { appServer: {} } }, { config: { appServer: {} } }])('keeps the entry %j', async (codex) => {
      writeConfig({ plugins: { entries: { codex } } })
      await mgr.keepCodexOff()
      expect(readConfig().plugins.entries).toEqual({ codex })
    })

    it('does not create a settings file', async () => {
      await mgr.keepCodexOff()
      expect(fs.existsSync(configPath)).toBe(false)
    })
  })

  // ── Write-lock serialization ───────────────────────────────────────

  describe('file access', () => {
    it.skipIf(process.platform === 'win32')('writes keys and settings for this account only', async () => {
      fs.writeFileSync(configPath, '{}')
      fs.chmodSync(configPath, 0o644)
      await mgr.writeConfig({ gateway: { mode: 'local' } })
      await mgr.saveAppConfig({ aiProvider: 'openai', byok: { apiKeys: { openai: 'sk-test' } } })
      const appConfigPath = (mgr as any).appConfigPath as string
      expect(appConfigPath.startsWith(tmpDir)).toBe(true)
      for (const file of [configPath, appConfigPath]) {
        expect(fs.statSync(file).mode & 0o777, path.basename(file)).toBe(0o600)
      }
    })
  })

  describe('write-lock serialization', () => {
    it('creates the OpenClaw folder on a computer that never had one', async () => {
      fs.rmSync(configDir, { recursive: true })
      await mgr.writeConfig({ gateway: { port: 18800 } })
      expect(readConfig().gateway.port).toBe(18800)
    })

    it('should serialize concurrent writeConfig calls', async () => {
      // Track write order
      const writeOrder: number[] = []
      const original = fs.writeFileSync.bind(fs)

      // First writeConfig triggers slow operation, second should wait
      const p1 = mgr.writeConfig({ agents: { defaults: { model: { primary: 'google/gemini-2.5-flash' } } } })
        .then(() => writeOrder.push(1))
      const p2 = mgr.writeConfig({ agents: { defaults: { model: { primary: 'openai/gpt-4o' } } } })
        .then(() => writeOrder.push(2))

      await Promise.all([p1, p2])

      // Both should complete (order is guaranteed by the lock)
      expect(writeOrder).toEqual([1, 2])
    })
  })

  // ── createDefaultConfig ────────────────────────────────────────────

  describe('settings for a new install', () => {
    it('go into the file whichever way it is created first', async () => {
      await mgr.applyProviderToOpenClaw({ aiProvider: 'local', local: { model: 'qwen3:8b' } })
      const config = readConfig()
      expect(config.tools).toEqual({ exec: { mode: 'ask' } })
      expect(config.commands).toBeUndefined()
      expect(config.agents.defaults.timeoutSeconds).toBe(600)
      expect(rosterEntries(config)).toEqual([{ id: 'main' }])
    })

    it('are never added to a file that exists', async () => {
      writeConfig({ gateway: { port: 1 } })
      await mgr.mutateConfig((config) => { config.gateway.port = 2 })
      expect(readConfig()).toEqual({ gateway: { port: 2 } })
    })
  })

  describe('createDefaultConfig', () => {
    it('should create a valid default config', async () => {
      await mgr.createDefaultConfig(18800)
      expect(fs.existsSync(configPath)).toBe(true)
      const config = readConfig()
      expect(config.gateway).toBeDefined()
      expect(config.gateway.port).toBe(18800)
      expect(config.agents).toBeDefined()
    })

    it('gives the main assistant every tool, and asks before it runs a command', async () => {
      await mgr.createDefaultConfig(18800)
      const config = readConfig()
      expect(config.agents.entries).toEqual({ main: {} })
      expect(config.tools).toEqual({ exec: { mode: 'ask' } })
      expect(config.commands).toBeUndefined()
    })

    it('names no model, because nobody has chosen one yet', async () => {
      await mgr.createDefaultConfig(18800)
      expect(readConfig().agents.defaults).not.toHaveProperty('model')
    })

    it('does not write the retired agents.defaults.compaction.mode', async () => {
      fs.writeFileSync(configPath, JSON.stringify({
        agents: { defaults: { compaction: { idle: false } } },
      }))
      await mgr.createDefaultConfig(18800)
      const compaction = readConfig().agents.defaults.compaction
      expect(compaction).toEqual({ idle: false })
    })
  })

  // ── app-config.json ────────────────────────────────────────────────

  describe('the settings of the app', () => {
    it('are never written into the file in place, so a crash leaves the old or the new one', async () => {
      await mgr.saveAppConfig({ aiProvider: 'byok' })
      const file = mgr.getAppConfigPath()
      const sameFile = path.join(tmpDir, 'same-file')
      fs.linkSync(file, sameFile)
      const before = fs.readFileSync(sameFile, 'utf8')

      await mgr.saveAppConfig({ aiProvider: 'local' })
      expect(fs.readFileSync(sameFile, 'utf8')).toBe(before)
      expect((await mgr.getAppConfig())?.aiProvider).toBe('local')
      expect(fs.readdirSync(path.dirname(file)).filter((name) => name.includes('.tmp'))).toEqual([])
    })

    it.each(['account', 'byok', 'local'])('keep the choice "%s"', async (aiProvider) => {
      await mgr.saveAppConfig({ aiProvider })
      expect((await mgr.getAppConfig()).aiProvider).toBe(aiProvider)
    })

    it('ask again when they name a provider that this build does not have', async () => {
      const byok = { provider: 'google', model: 'gemini-3.8-flash', apiKeys: { google: 'k' } }
      await mgr.saveAppConfig({ aiProvider: 'hosted', byok })
      const config = await mgr.getAppConfig()
      expect(config).not.toHaveProperty('aiProvider')
      expect(config.byok).toEqual(byok)
    })
  })
})
