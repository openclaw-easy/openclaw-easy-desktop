import { spawn, execFile, ChildProcess } from 'child_process'
import { promisify } from 'util'
import { app, BrowserWindow } from 'electron'
import * as os from 'os'
import * as path from 'path'
import * as net from 'net'
import * as http from 'http'
import { OpenClawEnvironment } from './openclaw-environment'
import { DEFAULT_GATEWAY_PORT } from '../shared/constants'
import type { AssistantStatus, AssistantStatusEvent, StartProblem, StartStage } from '../shared/assistantStatus'
import type { RepairResult } from '../shared/doctor'
import { detectSystemOpenClaw, getAugmentedPath } from './managers/system-openclaw-resolver'
import { findLegacyAuthCredentialFiles, isMigrationRequiredGatewayFailure } from './gateway-migration'
import { getOpenClawBundle } from './openclaw-bundle'
import { getDevOpenClawSpawn } from './dev-openclaw-runtime'
import { readOpenClawConfig } from './utils/openclaw-config-file'

const execFileAsync = promisify(execFile)
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * One `openclaw gateway <action>` invocation. Args, log label, and deadline
 * travel together so a caller cannot pair a fast timeout with a slow action.
 */
export interface GatewayCliAction {
  readonly args: readonly string[]
  readonly label: string
  readonly timeoutMs: number
}

/**
 * Stopping a gateway we do not own (launchd/systemd service).
 * `--force` is required: upstream refuses `gateway stop` whenever stdin/stdout
 * are not a TTY (runDaemonStop in src/cli/daemon-cli/lifecycle.ts), which is
 * always true for our piped spawns. That guard exists to stop scripts and
 * agents from killing an operator's gateway — the desktop IS the operator's
 * control surface and every stop here is a button they pressed. Without it,
 * Stop Assistant and every restart-to-apply-settings silently fail.
 */
export const GATEWAY_STOP_ACTION: GatewayCliAction = {
  args: ['gateway', 'stop', '--force'],
  label: 'stop',
  // Stop is one service transition with no health proof; measured 11s on macOS.
  timeoutMs: 30_000,
}

/**
 * Restarting a gateway we do not own.
 *
 * `gateway restart` is one supervised operation that hands the service back
 * running; stop-then-start is not equivalent. Stopping unloads the LaunchAgent
 * and a follow-up `start` has to re-bootstrap it, which can outrun the
 * caller's readiness window and leave the operator with no gateway at all —
 * strictly worse than the restart they asked for. Unlike stop, restart carries
 * no non-TTY guard upstream, so it needs no --force.
 *
 * The deadline must clear upstream's own health proof, not just the restart:
 * `runDaemonRestart` polls until the gateway answers before it exits, and
 * budgets that proof alone at 60s on POSIX / 180s on Windows
 * (POST_RESTART_HEALTH_ATTEMPTS and WINDOWS_POST_RESTART_HEALTH_TIMEOUT_MS in
 * src/cli/daemon-cli/lifecycle.ts). A deadline below that SIGTERMs a restart
 * that is still working: a healthy `gateway restart` measures 31-33s on macOS,
 * so the previous flat 30s killed every one of them mid-proof, reported a
 * failure, and re-ran the whole restart on the next binary — two teardowns for
 * one Apply Changes, with the success toast arriving after the UI gave up.
 */
export const GATEWAY_RESTART_ACTION: GatewayCliAction = {
  args: ['gateway', 'restart'],
  label: 'restart',
  timeoutMs: process.platform === 'win32' ? 240_000 : 90_000,
}

/** `gateway start` ends with the same health proof as restart, so it needs the same time. */
const GATEWAY_START_ACTION: GatewayCliAction = {
  args: ['gateway', 'start'],
  label: 'start',
  timeoutMs: GATEWAY_RESTART_ACTION.timeoutMs,
}

/**
 * Upstream's settings for a host app that supervises the Gateway itself
 * (docs/gateway/embedding.md). The lifeline makes the Gateway stop cleanly when
 * its stdin closes: the only way to ask nicely on Windows, where kill() always
 * ends the process at once, and it also stops a Gateway whose app has crashed.
 */
const EMBEDDED_GATEWAY_ENV = {
  OPENCLAW_GATEWAY_HOST_LIFELINE: 'stdin',
  OPENCLAW_NO_RESPAWN: '1',
  OPENCLAW_EXEC_SHELL_SNAPSHOT: '0',
  OPENCLAW_DISABLE_BONJOUR: '1',
  // Our installer does the updating, so upstream's update check is only traffic.
  OPENCLAW_NO_AUTO_UPDATE: '1',
}

/** Upstream's supervision rule: 1, 2, 4, 8 seconds, then give up. */
const MAX_FAST_FAILURES = 5

const DEFAULT_TIMING = {
  pollMs: 1_000,
  /** After this a start is not failing but busy: a first start migrates the databases. */
  slowStartMs: 60_000,
  /** How long a Gateway may take to finish its replies before it is ended. */
  stopGraceMs: 20_000,
  quitGraceMs: 8_000,
  /** How long closing the app waits for a Gateway or Doctor that has not finished its work. */
  quitLimitMs: 15 * 60_000,
  serviceListenMs: 15_000,
  restartBaseMs: 1_000,
  /** Running this long means the next crash is a new problem. */
  healthyMs: 60_000,
}

export type ProcessManagerTiming = typeof DEFAULT_TIMING

/**
 * How to invoke the OpenClaw CLI with the exact runtime a gateway spawn uses
 * (system binary, bundled node+mjs, or dev node+dist). Doctor repairs must run
 * with the same runtime so migrations match the CLI version being booted.
 */
interface OpenClawCli {
  cmd: string
  argsPrefix: string[]
  cwd: string
  env: NodeJS.ProcessEnv
}

// Forward declaration to avoid circular dependency
export type ConfigManager = {
  ensureGatewayConfigured(port: number): Promise<void>
  keepCodexOff(): Promise<void>
}

export type ProcessStatus = AssistantStatus

/**
 * Gateway mode determines how the desktop app interacts with the OpenClaw gateway:
 *
 * - 'external': An existing gateway is already running (started outside the desktop app).
 *   The desktop app connects to it as a GUI client without spawning anything.
 *
 * - 'system': The user has the core OpenClaw CLI installed system-wide, but the gateway
 *   is not running. The desktop app starts the gateway using the system binary.
 *
 * - 'bundled': No system OpenClaw found. The desktop app uses its own bundled copy.
 */
export type GatewayMode = 'external' | 'system' | 'bundled'

export interface GatewayModeInfo {
  mode: GatewayMode
  /** Path to the system openclaw binary (only set for 'system' mode) */
  systemBinaryPath?: string
  /** Port of the running/target gateway */
  port: number
}

/** Returns true for curl progress-meter and header lines — pure noise, not useful errors. */
export function isCurlNoiseLine(line: string): boolean {
  return (
    /^\s*\d+\s+\d+\s+\d+\s+\d+\s+\d+\s+\d+\s+\d+\s+\d+\s+[-\d:]+/.test(line) || // progress rows
    /^%\s+Total\s+%\s+Received/.test(line) ||   // header row 1
    /Dload\s+Upload\s+Total\s+Spent/.test(line) || // header row 2
    line.trim() === 'Command aborted by signal SIGTERM'
  )
}

/** Returns true for gateway stdout/stderr lines that are known noise (not actionable errors). */
export function isGatewayNoiseLine(line: string): boolean {
  const t = line.trim()
  return (
    t.includes('duplicate plugin id detected') ||
    t === 'Config warnings:' ||
    t.startsWith('RangeError:') ||
    t.includes('Maximum call stack size exceeded') ||
    t.startsWith('at ') || // stack trace frames
    /^\d+\s*\|/.test(t) || // source code snippet lines (e.g. "122 |   }")
    /^\^$/.test(t) || // caret pointing to error location
    t.includes('Failed to read config at') ||
    t === '' ||
    t === '(Use `node --trace-warnings ...` to show where the warning was created)'
  )
}

/** The update of our own OpenClaw, as long as the new version has not started once. */
export interface OpenClawUpdate {
  isUnproven(): boolean
  /** True when the earlier version is back and the app restarts to use it. */
  goBack(): Promise<boolean>
}

/** One Gateway process we started, with the facts its exit is judged by. */
class OwnedGateway {
  readonly spawnedAt = Date.now()
  readonly exited: Promise<void>
  hasExited = false
  exitCode: number | null = null
  readyAt: number | null = null
  /** Raw output, unlike the UI log: the noise filter would drop "run openclaw doctor --fix". */
  outputTail = ''

  constructor(readonly process: ChildProcess, onOutput: (text: string, isError: boolean) => void) {
    const read = (isError: boolean) => (data: Buffer | string) => {
      this.outputTail = (this.outputTail + data.toString()).slice(-4000)
      onOutput(data.toString(), isError)
    }
    process.stdout?.on('data', read(false))
    process.stderr?.on('data', read(true))
    // A Gateway that is already gone closes the pipe under us.
    process.stdin?.on('error', () => {})
    this.exited = new Promise((resolve) => {
      const settle = (code: number | null) => {
        this.hasExited = true
        this.exitCode = code
        resolve()
      }
      process.once('exit', settle)
      process.once('error', (error) => {
        onOutput(error.message, true)
        // 'error' also reports a failed kill, and that process is still there.
        if (process.pid === undefined) settle(null)
      })
    })
  }

  async exitsWithin(ms: number): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined
    await Promise.race([this.exited, new Promise<void>((resolve) => { timer = setTimeout(resolve, ms) })])
    clearTimeout(timer)
    return this.hasExited
  }

  /**
   * Ask for a clean stop, which the Gateway records, and force it only when that takes too
   * long. One that has not started yet may be upgrading its databases. It finishes that
   * first, which can take minutes, and is not forced here.
   */
  async end(graceMs: number): Promise<void> {
    if (this.hasExited) return
    if (process.platform === 'win32') this.process.stdin?.end()
    else this.process.kill('SIGTERM')
    if (this.readyAt === null) return this.exited
    if (await this.exitsWithin(graceMs)) return
    console.warn(`[ProcessManager] Gateway did not stop within ${graceMs / 1000}s — ending it`)
    this.process.kill('SIGKILL')
    await this.exited
  }
}

interface StartAttempt {
  cancelled: boolean
  done: Promise<boolean>
}

/**
 * Starts, watches and stops the OpenClaw Gateway.
 *
 * One start runs at a time: a second caller gets the same promise, and stop()
 * cancels it. A Gateway we did not start is only connected to.
 */
export class ProcessManager {
  private status: ProcessStatus = 'stopped'
  private stage: StartStage | undefined
  private problem: StartProblem | undefined
  private statusListeners: Array<(status: ProcessStatus) => void> = []
  private mainWindow: BrowserWindow | null = null
  private update: OpenClawUpdate | null = null
  private readonly openclawEnv: OpenClawEnvironment
  private readonly timing: ProcessManagerTiming

  private gatewayMode: GatewayMode = 'bundled'
  private systemBinaryPath: string | null = null
  private activePort = 0
  private gateway: OwnedGateway | null = null
  private doctor: Promise<boolean> | null = null
  /** The Gateways and Doctor runs of ours that have not ended. */
  private readonly children = new Set<ChildProcess>()
  /** Settles when everything we were asked to stop is gone. */
  private ending: Promise<unknown> = Promise.resolve()
  /** True when the service that now runs was brought up by our own `gateway start`. */
  private startedService = false

  private attempt: StartAttempt | null = null
  private activeRestart: Promise<boolean> | null = null
  private queuedRestart: Promise<boolean> | null = null
  /** Counts stop() calls, so that a restart in progress notices one. */
  private stopRequests = 0
  private fastFailures = 0
  private restartTimer: NodeJS.Timeout | null = null
  private externalMonitor: NodeJS.Timeout | null = null

  constructor(
    private readonly configPath: string,
    private readonly configManager?: ConfigManager,
    timing: Partial<ProcessManagerTiming> = {},
  ) {
    this.openclawEnv = new OpenClawEnvironment(configPath)
    this.timing = { ...DEFAULT_TIMING, ...timing }
  }

  setMainWindow(window: BrowserWindow | null) {
    this.mainWindow = window
  }

  setUpdate(update: OpenClawUpdate): void {
    this.update = update
  }

  // ── State ─────────────────────────────────────────────────────────────────

  getGatewayModeInfo(): GatewayModeInfo {
    return {
      mode: this.gatewayMode,
      systemBinaryPath: this.systemBinaryPath || undefined,
      port: this.activePort
    }
  }

  getStatus(): ProcessStatus {
    return this.status
  }

  getStartDetail(): { stage?: StartStage; problem?: StartProblem } {
    return { stage: this.stage, problem: this.problem }
  }

  getActivePort(): number {
    return this.activePort
  }

  /** Null in external mode: we have no handle on a Gateway we did not start. */
  getActivePid(): number | null {
    return this.gateway?.process.pid ?? null
  }

  /** Milliseconds since the current child was spawned (0 in external mode). */
  getUptime(): number {
    return this.gateway ? Date.now() - this.gateway.spawnedAt : 0
  }

  isRunning(): boolean {
    return this.status === 'running'
  }

  /** False for a Gateway that someone else started. */
  isOwnRunning(): boolean {
    return this.isRunning() && !this.isForeign()
  }

  private isForeign(): boolean {
    return this.gatewayMode === 'external' && !this.startedService
  }

  /**
   * Is a gateway actually serving on the configured port, whoever started it?
   *
   * `isRunning()` reports the status this manager tracks, which lags or misses
   * a gateway the desktop does not own — the launchd service (external mode),
   * or one started before the app. Restart-to-apply decisions must not use it:
   * a model change that skips the restart leaves the running gateway on the
   * OLD model, and the user gets an auth error naming the previous provider
   * while the UI shows the new model as active.
   *
   * Probes the port instead, so external and owned gateways answer the same.
   */
  async isGatewayReachable(): Promise<boolean> {
    return this.isPortListening(this.activePort || this.readConfiguredGatewayPort())
  }

  /** Subscribe to status changes outside the renderer (e.g. tray menu). Returns an unsubscribe fn. */
  onStatusChange(fn: (status: ProcessStatus) => void): () => void {
    this.statusListeners.push(fn)
    return () => { this.statusListeners = this.statusListeners.filter(f => f !== fn) }
  }

  private setStatus(status: ProcessStatus, detail: { stage?: StartStage; problem?: StartProblem } = {}) {
    if (this.status === status && this.stage === detail.stage && this.problem === detail.problem) return
    const changed = this.status !== status
    if (changed) console.log(`[ProcessManager] Status changed: ${this.status} → ${status}`)
    this.status = status
    this.stage = detail.stage
    this.problem = detail.problem
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      const event: AssistantStatusEvent = { status, ...detail, timestamp: new Date().toISOString() }
      this.mainWindow.webContents.send('openclaw:status-update', event)
    }
    if (!changed) return
    for (const fn of this.statusListeners) {
      try { fn(status) } catch (err) { console.error('[ProcessManager] Status listener threw:', err) }
    }
  }

  /** One line for the app log and the Activity page. */
  private report(message: string) {
    console.log(`[ProcessManager] ${message}`)
    this.emitLog(message)
  }

  private emitLog(message: string) {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      const timestamp = new Date().toISOString()
      this.mainWindow.webContents.send('openclaw:log-update', {
        timestamp,
        message,
        fullEntry: `[${timestamp}] ${message}`
      })
    }
  }

  private reportGatewayOutput(text: string, isError: boolean) {
    if (isError && text.includes('DeprecationWarning')) return
    const useful = text.split('\n').filter((l) => !isCurlNoiseLine(l) && !isGatewayNoiseLine(l)).join('\n').trim()
    if (!useful) return
    console.log(isError ? '[OpenClaw Gateway Error]' : '[OpenClaw Gateway]', useful)
    this.emitLog(`${isError ? '⚠️' : '🖥️'} ${useful}`)
  }

  // ── Start ─────────────────────────────────────────────────────────────────

  /**
   * Start the gateway, or connect to one that already runs. `prepare` is called
   * once the mode is known and before anything reads the config.
   */
  start(prepare?: (mode: GatewayModeInfo) => Promise<void>): Promise<boolean> {
    if (!this.attempt) this.fastFailures = 0
    return this.begin(prepare)
  }

  private begin(prepare?: (mode: GatewayModeInfo) => Promise<void>): Promise<boolean> {
    if (this.status === 'running') return Promise.resolve(true)
    if (this.attempt && !this.attempt.cancelled) return this.attempt.done

    this.cancelAutoRestart()
    const previous = this.attempt?.done
    const attempt: StartAttempt = { cancelled: false, done: Promise.resolve(false) }
    this.attempt = attempt
    this.setStatus('starting', { stage: this.fastFailures > 0 ? 'restarting' : undefined })
    attempt.done = (async () => {
      try {
        // A cancelled start may still be finishing its installation or its repair.
        await previous
        await this.ending
        return !attempt.cancelled && await this.runStart(attempt, prepare)
      } finally {
        if (this.attempt === attempt) this.attempt = null
      }
    })()
    return attempt.done
  }

  private async runStart(
    attempt: StartAttempt,
    prepare?: (mode: GatewayModeInfo) => Promise<void>,
  ): Promise<boolean> {
    let outcome: 'running' | 'wentBack' | StartProblem
    try {
      const mode = await this.detectGatewayMode()
      await prepare?.(mode)
      if (attempt.cancelled) return false
      this.gatewayMode = mode.mode
      this.systemBinaryPath = mode.systemBinaryPath || null
      this.startedService = false
      outcome = mode.mode === 'external'
        ? await this.connectExternal(attempt, mode.port)
        : await this.startOwned(attempt, mode)
    } catch (error: any) {
      console.error('[ProcessManager] Start error:', error)
      this.emitLog(`❌ The assistant could not start: ${error?.message ?? error}`)
      outcome = 'setup'
    }
    // stop() has already reported the new status.
    if (attempt.cancelled || outcome === 'wentBack') return false
    if (outcome === 'running') this.setStatus('running')
    else this.setStatus('error', { problem: outcome })
    return outcome === 'running'
  }

  /** Connect to a gateway that someone else runs. Nothing is spawned. */
  private async connectExternal(attempt: StartAttempt, port: number): Promise<'running' | StartProblem> {
    this.activePort = port
    this.report(`🔗 OpenClaw already runs on port ${port}, connecting…`)
    const ready = await this.waitUntilStarted(
      port,
      async () => !attempt.cancelled && await this.isPortListening(port),
      this.timing.slowStartMs,
    )
    if (attempt.cancelled) return 'crashed'
    if (!ready) {
      this.report('❌ The running OpenClaw gateway does not answer')
      return 'crashed'
    }
    this.report(`✅ Connected to the OpenClaw gateway on port ${port}`)
    this.startExternalMonitoring()
    return 'running'
  }

  private async startOwned(attempt: StartAttempt, mode: GatewayModeInfo): Promise<'running' | 'wentBack' | StartProblem> {
    this.activePort = mode.port
    await this.configManager?.ensureGatewayConfigured(mode.port)

    const cli = await this.resolveOwnedCli(mode)
    if (attempt.cancelled) return 'crashed'

    // Retired JSON credential files hard-block `gateway start` and break
    // model-runtime refresh on a booted gateway, so they are migrated first.
    if (this.hasLegacyAuthStores()) await this.runDoctorFix(cli)
    if (attempt.cancelled) return 'crashed'

    if (mode.mode === 'system' && process.platform === 'darwin' && await this.startSystemService(attempt, cli)) {
      return 'running'
    }
    if (attempt.cancelled) return 'crashed'

    let outcome = await this.runGateway(attempt, cli)
    if (outcome === 'settings' && !attempt.cancelled) {
      this.report('⚙️ OpenClaw needs to repair its settings or data first')
      // Doctor reports a problem as soon as one of its many checks fails, also when it
      // repaired what kept the Gateway from starting. So the Gateway decides.
      await this.runDoctorFix(cli)
      if (!attempt.cancelled) outcome = await this.runGateway(attempt, cli)
    }
    const isNew = mode.mode === 'bundled' && this.update?.isUnproven()
    if (isNew && outcome !== 'running' && !attempt.cancelled) {
      // One failure can have a passing cause, and going back takes the data back as well.
      outcome = await this.runGateway(attempt, cli)
      if (outcome !== 'running' && !attempt.cancelled) {
        this.report('↩️ The new OpenClaw does not start, going back to the earlier version')
        this.setStatus('starting', { stage: 'goingBack' })
        if (await this.update!.goBack()) return 'wentBack'
      }
    }
    if (outcome !== 'running' && !attempt.cancelled) this.report('❌ The assistant could not start')
    return outcome
  }

  private async resolveOwnedCli(mode: GatewayModeInfo): Promise<OpenClawCli> {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...this.openclawEnv.getEnvironmentVariables(),
      ...EMBEDDED_GATEWAY_ENV,
    }
    // Apps opened from the Finder do not get the shell's PATH.
    if (process.platform !== 'win32') env.PATH = getAugmentedPath()

    if (mode.mode === 'system') {
      return { cmd: mode.systemBinaryPath!, argsPrefix: [], cwd: os.homedir(), env }
    }
    await this.configManager?.keepCodexOff()
    if (!app.isPackaged) {
      const dev = getDevOpenClawSpawn()
      return { cmd: dev.runtime, argsPrefix: [dev.entry], cwd: dev.cwd, env }
    }
    const bundle = getOpenClawBundle()
    await bundle.ensureInstalled((message) => this.report(message))
    // Run openclaw under bundled Node (has node:sqlite); bun is install-only.
    return { cmd: bundle.getNodeBinary(), argsPrefix: [bundle.getOpenClawMjs()], cwd: bundle.getInstallDir(), env }
  }

  /** Prefer the user's own background service, if they installed one. */
  private async startSystemService(attempt: StartAttempt, cli: OpenClawCli): Promise<boolean> {
    try {
      await execFileAsync(cli.cmd, [...GATEWAY_START_ACTION.args], { timeout: GATEWAY_START_ACTION.timeoutMs })
    } catch (error: any) {
      console.warn('[ProcessManager] "openclaw gateway start" failed, starting it ourselves:', error.message)
      return false
    }
    // Without an installed service the command succeeds and starts nothing. A
    // service may also use another port than the one we asked for.
    const deadline = Date.now() + this.timing.serviceListenMs
    while (Date.now() < deadline && !attempt.cancelled) {
      const port = this.readConfiguredGatewayPort()
      if (await this.isPortListening(port)) {
        this.gatewayMode = 'external'
        this.startedService = true
        return await this.connectExternal(attempt, port) === 'running'
      }
      await sleep(this.timing.pollMs)
    }
    return false
  }

  private async runGateway(attempt: StartAttempt, cli: OpenClawCli): Promise<'running' | StartProblem> {
    const port = this.activePort
    this.report(`🚀 Starting OpenClaw on port ${port}…`)
    const args = [...cli.argsPrefix, 'gateway', 'run', '--port', String(port), '--bind', 'loopback']
    const gateway = new OwnedGateway(
      this.track(spawn(cli.cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], cwd: cli.cwd, env: cli.env, windowsHide: true })),
      (text, isError) => this.reportGatewayOutput(text, isError),
    )
    this.gateway = gateway
    void gateway.exited.then(() => this.handleExit(gateway))

    if (await this.waitUntilStarted(port, () => !attempt.cancelled && !gateway.hasExited)) {
      gateway.readyAt = Date.now()
      this.report('✅ OpenClaw is running')
      return 'running'
    }
    if (attempt.cancelled) return 'crashed'
    return isMigrationRequiredGatewayFailure(gateway.exitCode, gateway.outputTail) ? 'settings' : 'crashed'
  }

  private track<T extends ChildProcess>(child: T): T {
    this.children.add(child)
    child.once('exit', () => this.children.delete(child))
    return child
  }

  /**
   * Wait until the Gateway says it has started. There is no upper limit while
   * it lives: ending a slow start interrupts the migration it is busy with.
   */
  private async waitUntilStarted(
    port: number,
    isAlive: () => boolean | Promise<boolean>,
    maxSilenceMs = Infinity,
  ): Promise<boolean> {
    const beganAt = Date.now()
    let answeredAt = beganAt
    while (await isAlive()) {
      const answer = await this.probeStartup(port)
      if (answer === 'started') return await isAlive()
      if (answer === 'starting') answeredAt = Date.now()
      if (Date.now() - answeredAt >= maxSilenceMs) return false
      if (Date.now() - beganAt >= this.timing.slowStartMs && this.stage !== 'updatingData' && await isAlive()) {
        this.setStatus('starting', { stage: 'updatingData' })
        this.report('⏳ OpenClaw is updating your data, this can take a few minutes')
      }
      await sleep(this.timing.pollMs)
    }
    return false
  }

  /**
   * Upstream answers /startupz with `{ status }` since 2026.8.1. A Gateway
   * without it answers something else, and then any answer means it is up.
   */
  private probeStartup(port: number): Promise<'started' | 'starting' | 'silent'> {
    return new Promise((resolve) => {
      const req = http.get({ host: '127.0.0.1', port, path: '/startupz', timeout: 2_000 }, (res) => {
        let body = ''
        res.on('data', (chunk) => { body = (body + chunk).slice(0, 10_000) })
        res.once('error', () => resolve('silent'))
        res.once('end', () => {
          try {
            resolve(JSON.parse(body)?.status === 'starting' ? 'starting' : 'started')
          } catch {
            resolve('started')
          }
        })
      })
      req.once('error', () => resolve('silent'))
      req.once('timeout', () => { req.destroy(); resolve('silent') })
    })
  }

  // ── Supervision ───────────────────────────────────────────────────────────

  private handleExit(gateway: OwnedGateway): void {
    console.log(`[ProcessManager] Gateway exited with code ${gateway.exitCode}, pid=${gateway.process.pid}`)
    if (this.gateway !== gateway) return
    this.gateway = null
    // A start in progress judges the exit itself.
    if (this.status !== 'running' || gateway.readyAt === null) return
    if (Date.now() - gateway.readyAt >= this.timing.healthyMs) this.fastFailures = 0
    this.scheduleAutoRestart()
  }

  private scheduleAutoRestart(): void {
    this.fastFailures++
    if (this.fastFailures >= MAX_FAST_FAILURES) {
      this.report('❌ The assistant keeps stopping and was not started again')
      this.setStatus('error', { problem: 'crashed' })
      return
    }
    const delayMs = this.timing.restartBaseMs * 2 ** (this.fastFailures - 1)
    this.setStatus('starting', { stage: 'restarting' })
    this.report(`🔄 The assistant stopped unexpectedly, starting it again (${this.fastFailures}/${MAX_FAST_FAILURES - 1})`)
    this.restartTimer = setTimeout(async () => {
      this.restartTimer = null
      const ok = await this.begin()
      if (!ok && this.status === 'error' && this.problem === 'crashed') this.scheduleAutoRestart()
    }, delayMs)
  }

  private cancelAutoRestart(): void {
    if (this.restartTimer) clearTimeout(this.restartTimer)
    this.restartTimer = null
  }

  /** Poll a gateway we do not own; three missed probes in a row mean it is gone. */
  private startExternalMonitoring() {
    this.stopExternalMonitoring()
    let misses = 0
    this.externalMonitor = setInterval(async () => {
      if (await this.isPortListening(this.activePort)) {
        misses = 0
      } else if (++misses >= 3 && this.externalMonitor) {
        this.stopExternalMonitoring()
        this.setStatus('stopped')
        this.report('⚠️ The OpenClaw gateway is no longer running')
      }
    }, 5000)
  }

  private stopExternalMonitoring() {
    if (this.externalMonitor) clearInterval(this.externalMonitor)
    this.externalMonitor = null
  }

  // ── Stop and restart ──────────────────────────────────────────────────────

  /** The user's Stop: ends our Gateway, or asks the service to stop. */
  async stop(): Promise<boolean> {
    this.stopRequests++
    return this.endCurrent(this.timing.stopGraceMs)
  }

  /** Before the app closes. An upgrade of the databases may finish, a Gateway that hangs is ended. */
  async cancelStart(): Promise<void> {
    if (this.status !== 'starting') return
    const limit = setTimeout(() => {
      this.report('⚠️ OpenClaw did not finish in time and was ended')
      for (const child of this.children) child.kill('SIGKILL')
    }, this.timing.quitLimitMs)
    await this.stop()
    clearTimeout(limit)
  }

  /** The app is closing: end what we started and leave everyone else's Gateway alone. */
  async shutdown(): Promise<void> {
    this.stopRequests++
    if (this.isForeign()) {
      if (this.attempt) this.attempt.cancelled = true
      this.cancelAutoRestart()
      this.stopExternalMonitoring()
      return
    }
    await this.endCurrent(this.timing.quitGraceMs)
  }

  private async endCurrent(graceMs: number): Promise<boolean> {
    if (this.attempt) this.attempt.cancelled = true
    this.cancelAutoRestart()
    this.stopExternalMonitoring()
    this.fastFailures = 0

    if (this.gatewayMode === 'external' && this.status === 'running') {
      const stopped = await this.runGatewayCliAction(GATEWAY_STOP_ACTION)
      if (!stopped && await this.isPortListening(this.activePort)) {
        this.report('⚠️ The OpenClaw gateway could not be stopped')
        this.startExternalMonitoring()
        return false
      }
    }
    const gateway = this.gateway
    this.gateway = null
    const mayUpgrade = this.doctor !== null || gateway?.readyAt === null
    const notice = mayUpgrade && setTimeout(() => {
      this.setStatus('starting', { stage: 'finishing' })
      this.report('⏳ OpenClaw finishes updating your data before it stops')
    }, this.timing.pollMs * 2)
    this.ending = Promise.all([this.ending, gateway?.end(graceMs), this.doctor])
    await this.ending
    if (notice) clearTimeout(notice)
    // Someone may have asked for a new start in the meantime.
    if (this.attempt && !this.attempt.cancelled) return true
    if (this.status !== 'stopped') this.report('✅ The assistant is stopped')
    this.setStatus('stopped')
    return true
  }

  /**
   * Restart to apply settings. Changing provider, key and model in a row asks
   * for three restarts; those that arrive during one share a single next one,
   * because upstream holds back the bots after three quick restarts.
   */
  restart(): Promise<boolean> {
    this.queuedRestart ??= (async () => {
      await this.activeRestart
      this.queuedRestart = null
      this.activeRestart = this.runRestart().finally(() => { this.activeRestart = null })
      return this.activeRestart
    })()
    return this.queuedRestart
  }

  private async runRestart(): Promise<boolean> {
    const stopRequests = this.stopRequests
    // A gateway we do not own restarts as ONE CLI operation, see GATEWAY_RESTART_ACTION.
    if (this.gatewayMode === 'external' && this.status === 'running') {
      this.report('🔄 Restarting OpenClaw…')
      this.stopExternalMonitoring()
      if (await this.runGatewayCliAction(GATEWAY_RESTART_ACTION)) {
        this.activePort = this.readConfiguredGatewayPort()
        this.startExternalMonitoring()
        this.report('✅ OpenClaw restarted')
        return true
      }
      if (await this.isPortListening(this.activePort)) {
        this.report('⚠️ OpenClaw did not restart, stopping and starting it instead')
      } else {
        // It is down, or upgrading its databases, which a forced stop would end halfway.
        this.report('⚠️ OpenClaw has not come back from the restart, starting it again')
        this.setStatus('starting')
      }
    }
    await this.endCurrent(this.timing.stopGraceMs)
    return stopRequests === this.stopRequests && this.begin()
  }

  /**
   * The Repair button. Our own Gateway is stopped first; for the user's background
   * service OpenClaw does that itself. `saveCopy` may refuse the repair by throwing.
   */
  async repair(saveCopy: (run: (args: string[]) => Promise<string>) => Promise<unknown>): Promise<RepairResult> {
    const startAgain = this.status === 'running' || this.status === 'starting'
    if (this.gatewayMode !== 'external' || !startAgain) await this.stop()
    await this.attempt?.done

    const attempt: StartAttempt = { cancelled: false, done: Promise.resolve(false) }
    this.attempt = attempt
    let result: RepairResult = 'failed'
    attempt.done = (async () => {
      try {
        const mode = await this.detectGatewayMode()
        const systemBinaryPath = mode.systemBinaryPath ?? (mode.mode === 'external' ? await detectSystemOpenClaw() : null)
        // Our copy may have another version than the Gateway that uses this data.
        if (mode.mode === 'external' && !systemBinaryPath) {
          result = 'inUse'
          return false
        }
        const cli = await this.resolveOwnedCli(systemBinaryPath ? { mode: 'system', systemBinaryPath, port: mode.port } : mode)
        this.stopExternalMonitoring()
        this.setStatus('starting', { stage: 'updatingData' })
        await saveCopy(async (args) => {
          const { stdout } = await execFileAsync(cli.cmd, [...cli.argsPrefix, ...args], { cwd: cli.cwd, env: cli.env, windowsHide: true, maxBuffer: 16 * 1024 ** 2 })
          return stdout
        })
        if (!attempt.cancelled && await this.runDoctorFix(cli)) result = 'repaired'
      } catch (error: any) {
        this.report(`⚠️ The repair could not run: ${error.message}`)
      } finally {
        this.attempt = null
      }
      return false
    })()
    await attempt.done

    if (startAgain && !attempt.cancelled) await this.begin()
    else this.setStatus('stopped')
    return result
  }

  /** Clears the timers. A Gateway that is still there stops by itself when the app is gone. */
  destroy() {
    this.cancelAutoRestart()
    this.stopExternalMonitoring()
    if (this.attempt) this.attempt.cancelled = true
  }

  // ── OpenClaw CLI ──────────────────────────────────────────────────────────

  /** Run an `openclaw gateway <action>` with the system binary, else with our own copy. */
  private async runGatewayCliAction({ args, label, timeoutMs }: GatewayCliAction): Promise<boolean> {
    for (const [cmd, ...prefix] of await this.cliCandidates()) {
      try {
        await execFileAsync(cmd, [...prefix, ...args], { timeout: timeoutMs, windowsHide: true })
        console.log(`[ProcessManager] openclaw gateway ${label} succeeded (${cmd})`)
        return true
      } catch (err: any) {
        console.warn(`[ProcessManager] openclaw gateway ${label} failed (${cmd}):`, err.message)
      }
    }
    return false
  }

  private async cliCandidates(): Promise<string[][]> {
    const candidates: string[][] = []
    const systemBinary = await detectSystemOpenClaw()
    if (systemBinary) candidates.push([systemBinary])
    if (!app.isPackaged) {
      const dev = getDevOpenClawSpawn()
      candidates.push([dev.runtime, dev.entry])
    } else if (getOpenClawBundle().isReady()) {
      candidates.push([getOpenClawBundle().getNodeBinary(), getOpenClawBundle().getOpenClawMjs()])
    }
    return candidates
  }

  private hasLegacyAuthStores(): boolean {
    const legacy = findLegacyAuthCredentialFiles(path.dirname(this.configPath))
    if (legacy.length > 0) this.report(`🩺 Moving ${legacy.length} old sign-in file(s) to the new storage`)
    return legacy.length > 0
  }

  /**
   * Doctor is upstream's single owner for state migrations (legacy auth JSON →
   * SQLite, agent-DB schema cutovers); the desktop never migrates state itself.
   * It is not timed: ending it halfway would leave the data half migrated.
   */
  private runDoctorFix(cli: OpenClawCli): Promise<boolean> {
    this.setStatus('starting', { stage: 'updatingData' })
    this.report('🩺 Updating OpenClaw data…')
    this.doctor = new Promise<boolean>((resolve) => {
      const doctor = this.track(spawn(cli.cmd, [...cli.argsPrefix, 'doctor', '--fix', '--yes', '--non-interactive'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        cwd: cli.cwd,
        env: cli.env,
        windowsHide: true,
      }))
      let output = ''
      const capture = (data: Buffer | string) => { output = (output + data.toString()).slice(-4000) }
      doctor.stdout?.on('data', capture)
      doctor.stderr?.on('data', capture)
      doctor.on('error', (error) => {
        this.report(`⚠️ OpenClaw data could not be updated: ${error.message}`)
        resolve(false)
      })
      doctor.on('exit', (code) => {
        if (code === 0) this.report('✅ OpenClaw data is up to date')
        else this.report(`⚠️ OpenClaw data could not be updated (code ${code}):\n${output.trim().split('\n').slice(-8).join('\n')}`)
        resolve(code === 0)
      })
    }).finally(() => { this.doctor = null })
    return this.doctor
  }

  // ── Detection ─────────────────────────────────────────────────────────────

  /** Check if a port is accepting TCP connections on localhost. */
  private isPortListening(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = new net.Socket()
      const settle = (listening: boolean) => { socket.destroy(); resolve(listening) }
      socket.setTimeout(3000)
      socket.once('connect', () => settle(true))
      socket.once('error', () => settle(false))
      socket.once('timeout', () => settle(false))
      socket.connect(port, '127.0.0.1')
    })
  }

  /** The configured gateway port, or DEFAULT_GATEWAY_PORT if not set. */
  private readConfiguredGatewayPort(): number {
    try {
      return readOpenClawConfig(this.configPath).gateway?.port || DEFAULT_GATEWAY_PORT
    } catch {
      return DEFAULT_GATEWAY_PORT
    }
  }

  /** A running gateway wins over a system installation, which wins over our bundled copy. */
  private async detectGatewayMode(): Promise<GatewayModeInfo> {
    const port = this.readConfiguredGatewayPort()
    if (await this.isPortListening(port)) return { mode: 'external', port }
    const systemBinaryPath = await detectSystemOpenClaw()
    if (systemBinaryPath) return { mode: 'system', systemBinaryPath, port }
    return { mode: 'bundled', port }
  }
}
