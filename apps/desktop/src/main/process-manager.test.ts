import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as fs from 'fs'
import * as http from 'http'
import * as net from 'net'
import * as os from 'os'
import * as path from 'path'
import {
  ProcessManager,
  isCurlNoiseLine,
  isGatewayNoiseLine,
  GATEWAY_STOP_ACTION,
  GATEWAY_RESTART_ACTION,
} from './process-manager'

const fakeGateway = path.join(__dirname, '../test-utils/fake-openclaw.mjs')

// The tests must never find the OpenClaw that is installed or running on this computer.
vi.mock('../shared/constants', async (original) => ({
  ...(await original<typeof import('../shared/constants')>()),
  DEFAULT_GATEWAY_PORT: 1,
}))
const system = vi.hoisted(() => ({ openclaw: null as string | null }))
vi.mock('./managers/system-openclaw-resolver', () => ({
  detectSystemOpenClaw: async () => system.openclaw,
  getAugmentedPath: () => process.env.PATH,
}))
vi.mock('./dev-openclaw-runtime', () => ({
  getDevOpenClawSpawn: () => ({ runtime: process.execPath, entry: fakeGateway, cwd: os.tmpdir() }),
}))

interface Run {
  upgradeMs?: number
  startMs?: number
  stopMs?: number
  crashAfterMs?: number
  exitCode?: number
  stderr?: string
  legacy?: boolean
  ignoreStop?: boolean
}

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo
      server.close(() => resolve(port))
    })
  })

describe('ProcessManager', { timeout: 30_000 }, () => {
  let dir: string
  let port: number
  let manager: ProcessManager
  let events: Array<{ status: string; stage?: string; problem?: string }>
  const realPlatform = process.platform

  const plan = (runs: Run[], doctorExitCode = 0, more = {}) =>
    fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify({ runs, doctorExitCode, ...more }))
  const journal = (): Array<Record<string, any>> => {
    const file = path.join(dir, 'journal.jsonl')
    if (!fs.existsSync(file)) return []
    // Empty for a moment, between creating the file and writing the first line.
    return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
  }
  const count = (event: string) => journal().filter((entry) => entry.event === event).length
  const isAlive = (pid: number) => {
    try { return process.kill(pid, 0) } catch { return false }
  }
  const until = async (condition: () => boolean, ms = 25_000) => {
    const deadline = Date.now() + ms
    while (!condition()) {
      if (Date.now() > deadline) throw new Error('condition was not met in time')
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
  const create = (timing = {}) => {
    manager = new ProcessManager(path.join(dir, 'openclaw.json'), undefined, {
      pollMs: 20, slowStartMs: 5_000, stopGraceMs: 3_000, quitGraceMs: 3_000, restartBaseMs: 20, healthyMs: 60_000,
      ...timing,
    })
    manager.setMainWindow({
      isDestroyed: () => false,
      webContents: { send: (channel: string, event: any) => channel === 'openclaw:status-update' && events.push(event) },
    } as any)
    return manager
  }

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'process-manager-'))
    vi.stubEnv('FAKE_GATEWAY_DIR', dir)
    port = await freePort()
    fs.writeFileSync(path.join(dir, 'openclaw.json'), JSON.stringify({ gateway: { port } }))
    events = []
    create()
  })

  afterEach(async () => {
    Object.defineProperty(process, 'platform', { value: realPlatform })
    await manager.shutdown()
    for (const { pid } of journal()) if (isAlive(pid)) process.kill(pid, 'SIGKILL')
    vi.unstubAllEnvs()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('is running only once the Gateway says it has started', async () => {
    plan([{ startMs: 400 }])
    const beganAt = Date.now()
    expect(await manager.start()).toBe(true)
    expect(Date.now() - beganAt).toBeGreaterThanOrEqual(400)
    expect(manager.getStatus()).toBe('running')
    expect(manager.getActivePid()).toBe(journal()[0].pid)
  })

  it('accepts an older Gateway that has no startup page', async () => {
    plan([{ legacy: true }])
    expect(await manager.start()).toBe(true)
  })

  it('starts one Gateway when two callers ask at once', async () => {
    plan([{ startMs: 100 }])
    expect(await Promise.all([manager.start(), manager.start()])).toEqual([true, true])
    expect(count('run')).toBe(1)
  })

  it('lets a slow start finish and says that data is being updated', async () => {
    create({ slowStartMs: 100 })
    plan([{ startMs: 600 }])
    expect(await manager.start()).toBe(true)
    expect(events).toContainEqual(expect.objectContaining({ status: 'starting', stage: 'updatingData' }))
    expect(count('run')).toBe(1)
  })

  describe('after an update of our own OpenClaw', () => {
    const wentBack = vi.fn(async () => true)
    const startNewVersion = (runs: Run[], isUnproven = true) => {
      plan(runs)
      manager.setUpdate({ isUnproven: () => isUnproven, goBack: wentBack })
      return manager.start()
    }
    beforeEach(() => { wentBack.mockClear() })
    afterEach(() => { system.openclaw = null })

    it('goes back when the new version does not start, also not at a second try', async () => {
      expect(await startNewVersion([{ exitCode: 1 }])).toBe(false)
      expect(count('run')).toBe(2)
      expect(wentBack).toHaveBeenCalledOnce()
      expect(events.at(-1)).toMatchObject({ status: 'starting', stage: 'goingBack' })
    })

    it('goes back once when two callers start it', async () => {
      const first = startNewVersion([{ exitCode: 1 }])
      expect(await Promise.all([first, manager.start()])).toEqual([false, false])
      expect(wentBack).toHaveBeenCalledOnce()
    })

    it('keeps the new version when the second try works', async () => {
      expect(await startNewVersion([{ exitCode: 1 }, {}])).toBe(true)
      expect(wentBack).not.toHaveBeenCalled()
    })

    it('reports the failure when there is no way back', async () => {
      wentBack.mockResolvedValueOnce(false)
      expect(await startNewVersion([{ exitCode: 1 }])).toBe(false)
      expect(manager.getStartDetail().problem).toBe('crashed')
    })

    it('does not go back from a version that has started before', async () => {
      expect(await startNewVersion([{ exitCode: 1 }], false)).toBe(false)
      expect(count('run')).toBe(1)
      expect(wentBack).not.toHaveBeenCalled()
    })
  })

  it('can be stopped while it is still starting', async () => {
    plan([{ startMs: 60_000 }])
    const started = manager.start()
    await until(() => count('run') === 1)
    expect(await manager.stop()).toBe(true)
    expect(await started).toBe(false)
    expect(manager.getStatus()).toBe('stopped')
    expect(isAlive(journal()[0].pid)).toBe(false)
  })

  describe('while OpenClaw upgrades its databases', () => {
    beforeEach(() => { create({ stopGraceMs: 100, quitGraceMs: 100 }) })

    it.each(['stop', 'shutdown'] as const)('%s waits until that is done', async (action) => {
      plan([{ upgradeMs: 1_500 }])
      const started = manager.start()
      await until(() => count('run') === 1)
      await manager[action]()
      expect(count('upgraded')).toBe(1)
      expect(isAlive(journal()[0].pid)).toBe(false)
      expect(await started).toBe(false)
      expect(manager.getStatus()).toBe('stopped')
    })

    it('closing the app after a cancelled start waits as well', async () => {
      plan([{ upgradeMs: 1_500 }])
      void manager.start()
      await until(() => count('run') === 1)
      void manager.stop()
      await manager.cancelStart()
      expect(count('upgraded')).toBe(1)
    })

    it('closing the app does not wait for ever for a Gateway that hangs', async () => {
      create({ quitLimitMs: 300 })
      plan([{ startMs: 60_000, ignoreStop: true }])
      void manager.start()
      await until(() => count('run') === 1)
      void manager.stop()
      const beganAt = Date.now()
      await manager.cancelStart()
      expect(Date.now() - beganAt).toBeGreaterThanOrEqual(300)
      expect(isAlive(journal()[0].pid)).toBe(false)
    })

    it('says so when a stop has to wait', async () => {
      plan([{ upgradeMs: 1_500 }])
      void manager.start()
      await until(() => count('run') === 1)
      await manager.stop()
      expect(events).toContainEqual(expect.objectContaining({ status: 'starting', stage: 'finishing' }))
    })

    it('a restart to apply settings waits and then starts again', async () => {
      plan([{ upgradeMs: 1_500 }, {}])
      void manager.start()
      await until(() => count('run') === 1)
      expect(await manager.restart()).toBe(true)
      expect(journal().map(({ event }) => event)).toEqual(['run', 'upgraded', 'clean-stop', 'run'])
    })

    it('closing the app waits for Doctor', async () => {
      plan([{ exitCode: 78 }], 0, { doctorMs: 1_500 })
      const started = manager.start()
      await until(() => count('doctor') === 1)
      await manager.shutdown()
      expect(count('upgraded')).toBe(1)
      expect(await started).toBe(false)
      expect(count('run')).toBe(1)
    })

    it('does not stop a background service that has not come back from a restart yet', async () => {
      const service = http.createServer((_req, res) => res.end('{}'))
      await new Promise<void>((resolve) => { service.listen(port, '127.0.0.1', resolve) })
      plan([{}], 0, { commandExitCode: 1 })
      await manager.start()
      service.closeAllConnections()
      await new Promise((resolve) => service.close(resolve))
      expect(await manager.restart()).toBe(true)
      expect(journal().filter(({ event }) => event === 'command').map(({ args }) => args)).toEqual([['gateway', 'restart']])
    })
  })

  it('waits for the Gateway to finish its work before it reports a stop', async () => {
    plan([{ stopMs: 500 }])
    await manager.start()
    await manager.stop()
    expect(count('clean-stop')).toBe(1)
    expect(isAlive(journal()[0].pid)).toBe(false)
  })

  it('ends a Gateway that ignores the request to stop', async () => {
    create({ stopGraceMs: 200 })
    plan([{ ignoreStop: true }])
    await manager.start()
    expect(await manager.stop()).toBe(true)
    expect(isAlive(journal()[0].pid)).toBe(false)
  })

  it('asks for a clean stop on Windows, where a signal would end the Gateway at once', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    plan([{}])
    await manager.start()
    await manager.stop()
    expect(journal()).toEqual([
      expect.objectContaining({ event: 'run', lifeline: 'stdin' }),
      expect.objectContaining({ event: 'clean-stop', how: 'stdin' }),
    ])
  })

  it('starts again after a crash', async () => {
    plan([{ crashAfterMs: 500 }, {}])
    await manager.start()
    await until(() => count('run') === 2 && manager.isRunning())
    expect(events).toContainEqual(expect.objectContaining({ status: 'starting', stage: 'restarting' }))
  })

  it('tries again when a restart after a crash fails', async () => {
    plan([{ crashAfterMs: 500 }, { exitCode: 1 }, { exitCode: 1 }, {}])
    await manager.start()
    await until(() => count('run') === 4 && manager.isRunning())
  })

  it('gives up on a Gateway that keeps crashing right after it starts', async () => {
    plan([{ crashAfterMs: 500 }])
    await manager.start()
    await until(() => manager.getStatus() === 'error')
    expect(manager.getStartDetail().problem).toBe('crashed')
    expect(count('run')).toBe(5)
  })

  it('forgets earlier crashes after a healthy period', async () => {
    create({ healthyMs: 100 })
    plan([{ crashAfterMs: 400 }])
    await manager.start()
    await until(() => count('run') >= 7)
    expect(manager.getStatus()).not.toBe('error')
  })

  it('stays off when the user stops it between two attempts', async () => {
    create({ restartBaseMs: 300 })
    plan([{ crashAfterMs: 200 }])
    await manager.start()
    await until(() => manager.getStartDetail().stage === 'restarting')
    await manager.stop()
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(manager.getStatus()).toBe('stopped')
    expect(count('run')).toBe(1)
  })

  it('repairs once when the settings or data are refused, then starts', async () => {
    plan([{ exitCode: 78 }, {}])
    expect(await manager.start()).toBe(true)
    expect(journal().map((entry) => entry.event)).toEqual(['run', 'doctor', 'run'])
    expect(journal()[1].args).toEqual(['doctor', '--fix', '--yes', '--non-interactive'])
  })

  it('lets the Gateway decide whether a repair that reports a problem was enough', async () => {
    plan([{ exitCode: 78 }, {}], 1)
    expect(await manager.start()).toBe(true)
    expect(journal().map((entry) => entry.event)).toEqual(['run', 'doctor', 'run'])
  })

  it('does not go round in circles when the repair does not help', async () => {
    plan([{ exitCode: 78 }])
    expect(await manager.start()).toBe(false)
    expect(manager.getStartDetail().problem).toBe('settings')
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(journal().map((entry) => entry.event)).toEqual(['run', 'doctor', 'run'])
  })

  it('repairs with the assistant stopped, after a copy was saved, and starts it again', async () => {
    plan([{}])
    await manager.start()
    const saveCopy = vi.fn(async () => { expect(count('clean-stop')).toBe(1); expect(count('doctor')).toBe(0) })
    expect(await manager.repair(saveCopy)).toBe('repaired')
    expect(saveCopy).toHaveBeenCalledOnce()
    expect(journal().map(({ event }) => event)).toEqual(['run', 'clean-stop', 'doctor', 'run'])
    expect(manager.getStatus()).toBe('running')
  })

  it('leaves the assistant off after a repair when it was off before', async () => {
    plan([{}], 1)
    expect(await manager.repair(async () => {})).toBe('failed')
    expect(manager.getStatus()).toBe('stopped')
    expect(count('run')).toBe(0)
  })

  it('does not repair when the copy could not be saved', async () => {
    plan([{}])
    expect(await manager.repair(async () => { throw new Error('disk full') })).toBe('failed')
    expect(count('doctor')).toBe(0)
  })

  it('does not repair data that another OpenClaw is working with', async () => {
    const other = http.createServer((_req, res) => res.end('{}')).listen(port, '127.0.0.1')
    try {
      expect(await manager.repair(async () => {})).toBe('inUse')
      expect(count('doctor')).toBe(0)
    } finally {
      other.close()
    }
  })

  it('makes one more restart, not three, for three changes in a row', async () => {
    plan([{ startMs: 100 }])
    await manager.start()
    expect(await Promise.all([manager.restart(), manager.restart(), manager.restart()])).toEqual([true, true, true])
    expect(count('run')).toBe(2)
    const during = manager.restart()
    await until(() => count('run') === 3)
    expect(await Promise.all([during, manager.restart(), manager.restart()])).toEqual([true, true, true])
    expect(count('run')).toBe(4)
    expect(count('clean-stop')).toBe(3)
  })

  it('stays off when the user stops it during a restart', async () => {
    plan([{ stopMs: 200 }])
    await manager.start()
    const restarted = manager.restart()
    await until(() => manager.getActivePid() === null)
    await manager.stop()
    expect(await restarted).toBe(false)
    expect(manager.getStatus()).toBe('stopped')
    expect(count('run')).toBe(1)
  })

  it('changes the Gateway settings only while no Gateway is using them', async () => {
    const configManager = { ensureGatewayConfigured: vi.fn(async () => {}), keepCodexOff: async () => {} }
    const withSettings = () => new ProcessManager(path.join(dir, 'openclaw.json'), configManager as any, { pollMs: 20 })
    const other = http.createServer((_req, res) => res.end('{}')).listen(port, '127.0.0.1')
    const connected = withSettings()
    expect(await connected.start()).toBe(true)
    expect(configManager.ensureGatewayConfigured).not.toHaveBeenCalled()
    await connected.shutdown()
    await new Promise((resolve) => other.close(resolve))

    plan([{}])
    manager = withSettings()
    await manager.start()
    expect(configManager.ensureGatewayConfigured).toHaveBeenCalledOnce()
  })

  describe('Codex, whose packages our copy of OpenClaw lacks', () => {
    const settings = {
      ensureGatewayConfigured: async () => {},
      keepCodexOff: async () => fs.appendFileSync(path.join(dir, 'journal.jsonl'), '{"event":"codex-off"}\n'),
    }
    beforeEach(() => {
      manager = new ProcessManager(path.join(dir, 'openclaw.json'), settings as any, { pollMs: 20, serviceListenMs: 50 })
    })
    afterEach(() => { system.openclaw = null })

    it('is switched off before our copy starts or repairs anything', async () => {
      plan([{ exitCode: 78 }, {}])
      await manager.start()
      expect(journal().map(({ event }) => event)).toEqual(['codex-off', 'run', 'doctor', 'run'])
      await manager.stop()
      await manager.repair(async () => {})
      expect(journal().slice(-2).map(({ event }) => event)).toEqual(['codex-off', 'doctor'])
    })

    it.skipIf(realPlatform === 'win32')('is left alone in an OpenClaw the user installed', async () => {
      system.openclaw = path.join(dir, 'openclaw')
      fs.writeFileSync(system.openclaw, `#!/bin/sh\nexec "${process.execPath}" "${fakeGateway}" "$@"\n`, { mode: 0o755 })
      plan([{}])
      await manager.start()
      await manager.stop()
      await manager.repair(async () => {})
      expect([count('run'), count('doctor'), count('codex-off')]).toEqual([1, 1, 0])
    })
  })

  it('leaves a Gateway it did not start running when the app closes', async () => {
    const other = http.createServer((_req, res) => res.end(JSON.stringify({ ok: true, status: 'started' })))
    await new Promise<void>((resolve) => { other.listen(port, '127.0.0.1', resolve) })
    try {
      expect(await manager.start()).toBe(true)
      expect(manager.getGatewayModeInfo().mode).toBe('external')
      expect(manager.isOwnRunning()).toBe(false)
      await manager.shutdown()
      expect(await manager.isGatewayReachable()).toBe(true)
      expect(journal()).toEqual([])
    } finally {
      other.close()
    }
  })

  it('stops its own Gateway cleanly when the app closes', async () => {
    plan([{}])
    await manager.start()
    expect(manager.isOwnRunning()).toBe(true)
    await manager.shutdown()
    expect(count('clean-stop')).toBe(1)
    expect(manager.isOwnRunning()).toBe(false)
  })
})

describe('isCurlNoiseLine', () => {
  it('should detect curl progress rows', () => {
    expect(isCurlNoiseLine('  0  1234  0  1234  0  0  1234  0  0:00:01')).toBe(true)
    expect(isCurlNoiseLine(' 100  5678  100  5678  0  0  5678  0  0:00:02')).toBe(true)
  })

  it('should detect curl header row 1', () => {
    expect(isCurlNoiseLine('% Total    % Received % Xferd')).toBe(true)
  })

  it('should detect curl header row 2', () => {
    expect(isCurlNoiseLine('Dload  Upload   Total   Spent')).toBe(true)
  })

  it('should detect SIGTERM message', () => {
    expect(isCurlNoiseLine('Command aborted by signal SIGTERM')).toBe(true)
  })

  it('should NOT filter real curl errors', () => {
    expect(isCurlNoiseLine('curl: (7) Failed to connect to localhost port 18800')).toBe(false)
    expect(isCurlNoiseLine('curl: (6) Could not resolve host: example.com')).toBe(false)
  })

  it('should NOT filter real error messages', () => {
    expect(isCurlNoiseLine('Error: connection refused')).toBe(false)
    expect(isCurlNoiseLine('FATAL: gateway crashed')).toBe(false)
  })

  it('should NOT filter informational lines', () => {
    expect(isCurlNoiseLine('Gateway started on port 18800')).toBe(false)
    expect(isCurlNoiseLine('Listening on 127.0.0.1:18800')).toBe(false)
  })
})

describe('isGatewayNoiseLine', () => {
  it('should detect duplicate plugin warnings', () => {
    expect(isGatewayNoiseLine('duplicate plugin id detected: telegram')).toBe(true)
    expect(isGatewayNoiseLine('  duplicate plugin id detected: discord  ')).toBe(true)
  })

  it('should detect "Config warnings:" header', () => {
    expect(isGatewayNoiseLine('Config warnings:')).toBe(true)
  })

  it('should detect RangeError lines', () => {
    expect(isGatewayNoiseLine('RangeError: Maximum call stack size exceeded')).toBe(true)
    expect(isGatewayNoiseLine('RangeError: invalid array length')).toBe(true)
  })

  it('should detect Maximum call stack size exceeded', () => {
    expect(isGatewayNoiseLine('Maximum call stack size exceeded')).toBe(true)
  })

  it('should detect stack trace frames', () => {
    expect(isGatewayNoiseLine('    at Function.from (/path/to/file.js:10:5)')).toBe(true)
    expect(isGatewayNoiseLine('at processTicksAndRejections (node:internal/process/task_queues:95:5)')).toBe(true)
  })

  it('should detect source code snippet lines', () => {
    expect(isGatewayNoiseLine('122 |   }')).toBe(true)
    expect(isGatewayNoiseLine('  45|  const x = 1')).toBe(true)
  })

  it('should detect caret error indicator', () => {
    expect(isGatewayNoiseLine('^')).toBe(true)
  })

  it('should detect "Failed to read config at" messages', () => {
    expect(isGatewayNoiseLine('Failed to read config at /home/user/.openclaw/openclaw.json')).toBe(true)
  })

  it('should detect empty lines', () => {
    expect(isGatewayNoiseLine('')).toBe(true)
    expect(isGatewayNoiseLine('   ')).toBe(true)
  })

  it('should detect node trace-warnings hint', () => {
    expect(isGatewayNoiseLine('(Use `node --trace-warnings ...` to show where the warning was created)')).toBe(true)
  })

  it('should NOT filter real gateway errors', () => {
    expect(isGatewayNoiseLine('Error: EADDRINUSE: address already in use :::18800')).toBe(false)
    expect(isGatewayNoiseLine('TypeError: Cannot read properties of undefined')).toBe(false)
  })

  it('should NOT filter gateway status messages', () => {
    expect(isGatewayNoiseLine('Gateway started on port 18800')).toBe(false)
    expect(isGatewayNoiseLine('Channel telegram connected')).toBe(false)
    expect(isGatewayNoiseLine('Processing message from user@example.com')).toBe(false)
  })

  it('should NOT filter actual error outputs that happen to contain numbers', () => {
    expect(isGatewayNoiseLine('Error: port 18800 is already in use')).toBe(false)
  })
})

describe('gateway CLI actions', () => {
  // Upstream's own post-restart health budget, from
  // src/cli/daemon-cli/lifecycle.ts. `gateway restart` polls until the gateway
  // answers before it exits, so our deadline has to clear these or we SIGTERM
  // a restart that is still working.
  const UPSTREAM_RESTART_HEALTH_BUDGET_MS = process.platform === 'win32' ? 180_000 : 60_000

  it('gives restart more time than upstream spends proving health', () => {
    expect(GATEWAY_RESTART_ACTION.timeoutMs).toBeGreaterThan(UPSTREAM_RESTART_HEALTH_BUDGET_MS)
  })

  it('gives restart more time than a healthy restart actually costs', () => {
    // Measured on macOS: a healthy `openclaw gateway restart` is 31-33s
    // (teardown + boot + health proof), which is why a flat 30s deadline killed
    // every one of them and re-ran the whole restart on the next binary.
    expect(GATEWAY_RESTART_ACTION.timeoutMs).toBeGreaterThan(33_000)
  })

  it('keeps stop cheaper than restart — stop has no health proof', () => {
    expect(GATEWAY_STOP_ACTION.timeoutMs).toBeLessThan(GATEWAY_RESTART_ACTION.timeoutMs)
  })

  it('binds each label to the args it actually runs', () => {
    expect(GATEWAY_STOP_ACTION.args).toEqual(['gateway', 'stop', '--force'])
    expect(GATEWAY_STOP_ACTION.label).toBe('stop')
    expect(GATEWAY_RESTART_ACTION.args).toEqual(['gateway', 'restart'])
    expect(GATEWAY_RESTART_ACTION.label).toBe('restart')
  })
})
