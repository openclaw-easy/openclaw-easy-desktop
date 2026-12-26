import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as fs from 'fs'
import * as http from 'http'
import * as net from 'net'
import * as os from 'os'
import * as path from 'path'
import { app } from 'electron'
import { OpenClawManager } from './openclaw-manager'

const places = vi.hoisted(() => ({ home: '' }))
const fakeGateway = path.join(__dirname, '../test-utils/fake-openclaw.mjs')

// The tests must never find the OpenClaw that is installed or running on this computer.
vi.mock('os', async (original) => {
  const real = await original<typeof import('os')>()
  return { ...real, default: { ...real, homedir: () => places.home }, homedir: () => places.home }
})
vi.mock('./managers/system-openclaw-resolver', () => ({
  detectSystemOpenClaw: async () => null,
  getAugmentedPath: () => process.env.PATH,
}))
vi.mock('./dev-openclaw-runtime', async (original) => ({
  ...(await original<typeof import('./dev-openclaw-runtime')>()),
  getDevOpenClawSpawn: () => ({ runtime: process.execPath, entry: fakeGateway, cwd: os.tmpdir() }),
}))

let manager: OpenClawManager
const file = (name: string) => path.join(places.home, name)
const commands = () =>
  fs.existsSync(file('journal.jsonl'))
    ? fs.readFileSync(file('journal.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
    : []

beforeEach(async () => {
  places.home = fs.mkdtempSync(path.join(os.tmpdir(), 'openclaw-manager-'))
  vi.stubEnv('FAKE_GATEWAY_DIR', places.home)
  vi.mocked(app.getPath).mockImplementation((name) => (name === 'home' ? places.home : file(name)))
  const port = await new Promise<number>((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo
      server.close(() => resolve(port))
    })
  })
  fs.mkdirSync(file('.openclaw'))
  fs.writeFileSync(file('.openclaw/openclaw.json'), JSON.stringify({
    gateway: { port },
    plugins: { entries: { 'openclaw-weixin': { enabled: true } } },
  }))
  manager = new OpenClawManager()
})

afterEach(async () => {
  await manager.shutdown()
  vi.unstubAllEnvs()
  fs.rmSync(places.home, { recursive: true, force: true })
})

it('checks the WeChat plugin after any start, also after a second try', { timeout: 30_000 }, async () => {
  fs.writeFileSync(file('plan.json'), JSON.stringify({ runs: [{ exitCode: 1 }, {}] }))
  const pluginChecks = () => commands().filter(({ args }) => args?.join(' ') === 'plugins list --json')

  expect(await manager.start()).toBe(false)
  expect(pluginChecks()).toHaveLength(0)

  expect(await manager.restart()).toBe(true)
  await vi.waitFor(() => expect(pluginChecks()).toHaveLength(1), 20_000)
})

describe('with a Gateway that runs already', () => {
  const settings = {
    agents: { defaults: { model: 'venice/some-model' }, entries: { main: { models: { 'google/x': { agentRuntime: { id: 'pi' } } } } } },
    models: { providers: { ollama: { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: 'ollama-local', models: [] } } },
    plugins: { entries: { 'openclaw-weixin': { enabled: true } } },
  }
  const signIns = JSON.stringify({ version: 1, profiles: { 'openai-codex:default': { type: 'oauth', provider: 'openai-codex' } } })
  let gateway: http.Server

  beforeEach(async () => {
    const { port } = JSON.parse(fs.readFileSync(file('.openclaw/openclaw.json'), 'utf8')).gateway
    gateway = http.createServer((_, res) => res.end(JSON.stringify({ ok: true, status: 'started' })))
    await new Promise<void>((resolve) => gateway.listen(port, '127.0.0.1', resolve))
    fs.writeFileSync(file('.openclaw/openclaw.json'), JSON.stringify({ gateway: { port }, ...settings }))
    fs.mkdirSync(file('.openclaw/agents/main/agent'), { recursive: true })
    fs.writeFileSync(file('plan.json'), JSON.stringify({ runs: [{}] }))
    fs.writeFileSync(file('.openclaw/agents/main/agent/auth-profiles.json'), signIns)
  })
  afterEach(() => new Promise<void>((resolve) => { gateway.close(() => resolve()) }))

  it('changes nothing in an OpenClaw that somebody else set up', async () => {
    const before = fs.readFileSync(file('.openclaw/openclaw.json'), 'utf8')
    expect(await manager.start()).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(fs.readFileSync(file('.openclaw/openclaw.json'), 'utf8')).toBe(before)
    expect(fs.readFileSync(file('.openclaw/agents/main/agent/auth-profiles.json'), 'utf8')).toBe(signIns)
    expect(commands()).toEqual([])
  })

  it('still keeps the AI working that the user chose in this app', async () => {
    await manager.getConfigManager().saveAppConfig({ aiProvider: 'local', local: { model: 'qwen3:8b' } })
    expect(await manager.start()).toBe(true)
    const { models } = JSON.parse(fs.readFileSync(file('.openclaw/openclaw.json'), 'utf8'))
    expect(models.providers.ollama).toMatchObject({ baseUrl: 'http://127.0.0.1:11434', api: 'ollama' })
  })
})
