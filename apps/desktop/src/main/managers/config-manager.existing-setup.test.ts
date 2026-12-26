import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { parseJson5 } from '../utils/json5'

let mockHome: string
vi.mock('electron', () => ({
  app: { getPath: vi.fn((name: string) => (name === 'home' ? mockHome : path.join(mockHome, name))) },
}))

import { ConfigManager } from './config-manager'
import { Logger } from './logger'

/** What a careful OpenClaw user has: written by hand, never touched by our app. */
const HAND_WRITTEN = `// Home server. Do not touch the ports!
{
  gateway: {
    mode: "local",
    port: 19001,
    bind: "lan", // reachable from my phone
    auth: { mode: "password", password: "\${OPENCLAW_GATEWAY_PASSWORD}" },
    controlUi: { allowedOrigins: ["https://claw.example.net"] },
  },
  agents: {
    defaults: { model: "anthropic/claude-opus-5", timeoutSeconds: 900 },
    entries: {
      home: { default: true, tools: { allow: ["read", "web_fetch"], deny: ["exec"] } },
      work: { model: { primary: "lab/llama-70b", fallbacks: ["ollama/qwen3:8b"] } },
    },
  },
  models: {
    providers: {
      anthropic: { apiKey: { source: "env", provider: "default", id: "ANTHROPIC_API_KEY" } },
      lab: {
        baseUrl: "https://llm.example.net/v1",
        api: "openai-completions",
        apiKey: { source: "exec", provider: "vault", id: "llm/key" },
        models: [{ id: "llama-70b", name: "Lab Llama", compat: { thinkingFormat: "together" } }],
      },
    },
  },
  channels: {
    defaults: { groupPolicy: "allowlist" },
    telegram: { botToken: { source: "file", provider: "default", id: "/telegram/token" }, dmPolicy: "allowlist", allowFrom: ["tg:1"] },
    slack: { botToken: "\${SLACK_BOT_TOKEN}", appToken: { source: "env", provider: "default", id: "SLACK_APP_TOKEN" } },
  },
  tools: {
    web: { search: { provider: "brave", maxResults: 3 }, fetch: { enabled: false } },
    elevated: { enabled: false, allowFrom: { telegram: ["tg:1"] } },
  },
  commands: { bash: false },
  plugins: { entries: { "my-local-plugin": { enabled: false }, "openclaw-weixin": { enabled: true } } },
  skills: { entries: { weather: { apiKey: { source: "env", provider: "default", id: "WEATHER_KEY" } } } },
}
`

/** Without the mode the Gateway does not start, so the app has to add it. */
const WITHOUT_MODE = HAND_WRITTEN.replace('    mode: "local",\n', '')

/** Every value in `before` must still be there; the app may only add. */
function expectKept(before: any, after: any, at = 'config'): void {
  if (Array.isArray(before)) {
    for (const item of before) expect(after, at).toContainEqual(item)
  } else if (before && typeof before === 'object') {
    for (const [key, value] of Object.entries(before)) expectKept(value, after?.[key], `${at}.${key}`)
  } else {
    expect(after, at).toEqual(before)
  }
}

describe('ConfigManager with an OpenClaw setup our app did not write', () => {
  let configDir: string
  let configPath: string
  let logger: Logger
  let mgr: ConfigManager

  beforeEach(() => {
    mockHome = fs.mkdtempSync(path.join(os.tmpdir(), 'existing-setup-'))
    configDir = path.join(mockHome, '.openclaw')
    configPath = path.join(configDir, 'openclaw.json')
    fs.mkdirSync(configDir)
    logger = new Logger()
    mgr = new ConfigManager(logger)
    mgr.setCommandExecutor({ executeCommand: async () => '' })
  })

  afterEach(() => {
    fs.rmSync(mockHome, { recursive: true, force: true })
  })

  const put = (name: string, content: string) => fs.writeFileSync(path.join(configDir, name), content)
  const read = (name = 'openclaw.json') => fs.readFileSync(path.join(configDir, name), 'utf8')

  /** Every config step the app runs between opening and a running Gateway. */
  async function launch(port = 19001) {
    await mgr.repairGatewayRejections()
    await mgr.reconcileActiveProvider()
    await mgr.ensureGatewayConfigured(port)
  }

  it('does not touch a hand-written file that works', async () => {
    put('openclaw.json', HAND_WRITTEN)
    await launch()
    expect(read()).toBe(HAND_WRITTEN)
  })

  it('keeps every setting of a hand-written file across two launches', async () => {
    put('openclaw.json', WITHOUT_MODE)
    await launch()
    await launch()
    expectKept(parseJson5(HAND_WRITTEN), JSON.parse(read()))
  })

  it('settles after one launch: the second one writes nothing', async () => {
    put('openclaw.json', WITHOUT_MODE)
    await launch()
    const first = read()
    fs.utimesSync(configPath, 1, 1)
    await launch()
    expect(read()).toBe(first)
    expect(fs.statSync(configPath).mtimeMs).toBe(1000)
  })

  it('keeps a copy with the comments when it has to rewrite a commented file', async () => {
    put('openclaw.json', WITHOUT_MODE)
    await launch()
    expect(read('openclaw.json.with-comments')).toBe(WITHOUT_MODE)
  })

  it('keeps every setting when the user changes one thing in the app', async () => {
    put('openclaw.json', HAND_WRITTEN)
    await mgr.mutateConfig((config) => {
      config.browser = { enabled: true }
    })
    const after = JSON.parse(read())
    expect(after).toEqual({ ...(parseJson5(HAND_WRITTEN) as object), browser: { enabled: true } })
  })

  it('keeps the other providers, their keys and their secret references when a provider is saved', async () => {
    put('openclaw.json', HAND_WRITTEN)
    await mgr.applyProviderToOpenClaw({
      aiProvider: 'byok',
      byok: { provider: 'google', model: 'gemini-3.5-flash', apiKeys: { google: 'g-key' } },
    })
    const before = parseJson5(HAND_WRITTEN) as any
    const after = JSON.parse(read())
    expect(after.models.providers.anthropic).toEqual(before.models.providers.anthropic)
    expect(after.models.providers.lab).toEqual(before.models.providers.lab)
    expect(after.agents.defaults.model.primary).toBe('google/gemini-3.5-flash')
  })

  it.each([
    ['a mistake in the file', '{ gateway: { port: 19001 }, channels: { telegram: { botToken: "1:a" } }'],
    ['an empty file', ''],
    ['a file that is not settings', 'null'],
    ['a missing include', '{ "channels": { "$include": "./channels.json5" }, "gateway": { "port": 19001 } }'],
    ['an include with a mistake', '{ "agents": { "$include": "./broken.json5" } }'],
    ['an include that includes itself', '{ "agents": { "$include": "./loop.json5" } }'],
  ])('never writes when it cannot read everything: %s', async (_name, content) => {
    put('openclaw.json', content)
    put('broken.json5', '{ defaults: ')
    put('loop.json5', '{ "$include": "./loop.json5" }')
    put('openclaw.json.bak', '{"gateway":{"port":1}}')
    const files = fs.readdirSync(configDir).sort()

    await launch().catch(() => {})
    await expect(mgr.loadConfig()).rejects.toThrow('Cannot read')
    await expect(mgr.mutateConfig((config) => { config.browser = { enabled: true } })).rejects.toThrow('Cannot read')
    await expect(mgr.writeConfig({ gateway: { port: 5 } })).rejects.toThrow('Cannot read')
    await expect(mgr.applyProviderToOpenClaw({ aiProvider: 'local', local: { model: 'qwen3:8b' } })).rejects.toThrow('Cannot read')

    expect(read()).toBe(content)
    expect(read('openclaw.json.bak')).toBe('{"gateway":{"port":1}}')
    expect(fs.readdirSync(configDir).sort()).toEqual(files)
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('does not mistake a locked file for a missing one', async () => {
    put('openclaw.json', HAND_WRITTEN)
    fs.chmodSync(configPath, 0o000)
    await expect(mgr.mutateConfig((config) => { config.browser = {} })).rejects.toThrow('Cannot read')
    fs.chmodSync(configPath, 0o600)
    expect(read()).toBe(HAND_WRITTEN)
  })

  it('tells the user once that the file cannot be read, and stops when it is fixed', async () => {
    put('openclaw.json', '{ gateway: ')
    await mgr.loadConfig().catch(() => {})
    await mgr.loadConfig().catch(() => {})
    expect(mgr.getNotices()).toEqual([
      { id: 'configUnreadable', params: { file: configPath, reason: 'Unexpected end of file (line 1, column 12)' } },
    ])
    put('openclaw.json', '{ gateway: {} }')
    await mgr.loadConfig()
    expect(mgr.getNotices()).toEqual([])
  })

  describe('settings split over several files', () => {
    const ROOT = '{\n  // split up\n  gateway: { mode: "local", port: 19001 },\n  agents: { $include: "./agents.json5" },\n  channels: { $include: ["./a.json5", "./b.json5"] },\n}\n'
    beforeEach(() => {
      put('openclaw.json', ROOT)
      put('agents.json5', '{ defaults: { model: { primary: "anthropic/claude-opus-5" } }, entries: { home: { name: "Home" } } }')
      put('a.json5', '{ telegram: { botToken: "1:a", allowFrom: ["tg:1"] } }')
      put('b.json5', '{ telegram: { enabled: true, allowFrom: ["tg:2"] } }')
    })

    it('reads the settings the way the Gateway does', async () => {
      const config = await mgr.loadConfig()
      expect(config.agents.entries.home.name).toBe('Home')
      expect(config.channels.telegram).toEqual({ botToken: '1:a', enabled: true, allowFrom: ['tg:1', 'tg:2'] })
    })

    it('writes a change into the file that owns it and leaves the main file alone', async () => {
      await mgr.mutateConfig((config) => {
        config.agents.entries.home.name = 'House'
      })
      expect(read()).toBe(ROOT)
      expect(JSON.parse(read('agents.json5'))).toEqual({
        defaults: { model: { primary: 'anthropic/claude-opus-5' } },
        entries: { home: { name: 'House' } },
      })
    })

    it('keeps the include directives when something else changes', async () => {
      await mgr.mutateConfig((config) => {
        config.browser = { enabled: true }
      })
      expect(JSON.parse(read()).agents).toEqual({ $include: './agents.json5' })
      expect(JSON.parse(read()).channels).toEqual({ $include: ['./a.json5', './b.json5'] })
    })

    it('refuses a change that several files own, changes nothing and says which file', async () => {
      const before = fs.readdirSync(configDir).map((name) => [name, read(name)])
      await expect(
        mgr.mutateConfig((config) => {
          config.browser = { enabled: true }
          config.channels.telegram.enabled = false
        }),
      ).rejects.toThrow('has to be edited by hand')
      expect(fs.readdirSync(configDir).map((name) => [name, read(name)])).toEqual(before)
      expect(mgr.getNotices()).toEqual([
        { id: 'configSplitFile', params: { file: path.join(configDir, 'b.json5'), setting: 'channels.telegram.enabled' } },
      ])
    })

    it('never writes to a shared file outside the settings folder', async () => {
      const shared = path.join(mockHome, 'shared.json5')
      fs.writeFileSync(shared, '{ entries: { home: {} } }')
      put('openclaw.json', JSON.stringify({ agents: { $include: shared } }))
      await expect(mgr.mutateConfig((config) => { config.agents.entries.home.name = 'x' })).rejects.toThrow('edited by hand')
      expect(fs.readFileSync(shared, 'utf8')).toBe('{ entries: { home: {} } }')
    })

    it('a launch does not break the split', async () => {
      await launch()
      expect(JSON.parse(read()).agents).toEqual({ $include: './agents.json5' })
      expect(JSON.parse(read()).channels).toEqual({ $include: ['./a.json5', './b.json5'] })
      expectKept({ entries: { home: { name: 'Home' } } }, parseJson5(read('agents.json5')))
    })
  })

  it('writes through a link instead of replacing it', async () => {
    const real = path.join(mockHome, 'dotfiles.json')
    fs.writeFileSync(real, '{"gateway":{"port":19001}}')
    fs.symlinkSync(real, configPath)
    await mgr.mutateConfig((config) => { config.gateway.port = 19002 })
    expect(fs.lstatSync(configPath).isSymbolicLink()).toBe(true)
    expect(JSON.parse(fs.readFileSync(real, 'utf8')).gateway.port).toBe(19002)
  })

  it.skipIf(process.platform === 'win32')('keeps the file private', async () => {
    put('openclaw.json', '{}')
    await mgr.mutateConfig((config) => { config.gateway = { port: 1 } })
    expect(fs.statSync(configPath).mode & 0o777).toBe(0o600)
  })

  it('keeps a change made between loading and saving', async () => {
    put('openclaw.json', '{"channels":{"telegram":{"enabled":true}}}')
    const loaded = await mgr.loadConfig()
    put('openclaw.json', '{"channels":{"telegram":{"enabled":true}},"hooks":{"enabled":true}}')
    loaded.channels.telegram.enabled = false
    await mgr.writeConfig(loaded)
    expect(JSON.parse(read())).toEqual({ channels: { telegram: { enabled: false } }, hooks: { enabled: true } })
  })

  it('leaves agents alone when the saved provider choice is incomplete', async () => {
    put('openclaw.json', JSON.stringify({ agents: { entries: { main: { model: 'anthropic/claude-opus-5' } } } }))
    await mgr.applyProviderToOpenClaw({ aiProvider: 'byok' })
    expect(JSON.parse(read()).agents.entries.main).toEqual({ model: 'anthropic/claude-opus-5' })
  })
})
