import * as path from 'path'
import * as os from 'os'
import { BrowserWindow } from 'electron'
import { ProcessManager, ProcessStatus, GatewayModeInfo, type OpenClawUpdate } from './process-manager.js'
import { ChannelManager } from './channel-manager.js'
import { OpenClawEnvironment } from './openclaw-environment'
import { Logger } from './managers/logger'
import { OpenClawCommandExecutor } from './managers/openclaw-command-executor'
import { ConfigManager } from './managers/config-manager'
import { DEFAULT_GATEWAY_PORT } from '../shared/constants'
import { defaultByokModelId } from '../shared/providerModels'
import { AgentBindingManager } from './managers/agent-binding-manager'
import { DoctorManager } from './managers/doctor-manager'
import type { DoctorReport, RepairResult } from '../shared/doctor'
import { runOpenaiCodexLegacyMigration } from './managers/openai-codex-legacy-migration'
import { agentModel, runningAgents } from './managers/agent-roster'
import { getPrimaryModel } from '../shared/modelRef'

export class OpenClawManager {
  private processManager: ProcessManager
  private channelManager: ChannelManager
  private openclawEnv: OpenClawEnvironment
  private gatewayPort: number = DEFAULT_GATEWAY_PORT  // Track active gateway port (matches official OpenClaw default)
  private lastStatusLogTime: number = 0  // Track last time we logged status

  // Specialized managers
  private logger: Logger
  private executor: OpenClawCommandExecutor
  private configManager: ConfigManager
  private agentBindingManager: AgentBindingManager
  private doctorManager: DoctorManager

  constructor() {
    const configPath = this.getConfigPath()

    // Initialize logger and config manager first
    this.logger = new Logger()
    this.configManager = new ConfigManager(this.logger)

    this.processManager = new ProcessManager(configPath, this.configManager)
    this.processManager.onStatusChange((status) => { if (status === 'running') this.onGatewayRunning() })
    this.openclawEnv = new OpenClawEnvironment(configPath)
    this.executor = new OpenClawCommandExecutor(configPath)
    this.channelManager = new ChannelManager(configPath, this.configManager, this.executor)

    // ConfigManager shells out to `openclaw models auth paste-*` to sync
    // credentials into the per-agent SQLite auth store.
    this.configManager.setCommandExecutor(this.executor)

    this.agentBindingManager = new AgentBindingManager(this.configManager)
    this.doctorManager = new DoctorManager(this.executor)
  }

  private getConfigPath(): string {
    return path.join(os.homedir(), '.openclaw', 'openclaw.json')
  }

  setMainWindow(window: BrowserWindow | null) {
    this.mainWindow = window
    this.processManager.setMainWindow(window)
    this.channelManager.setMainWindow(window)
  }

  private mainWindow: BrowserWindow | null = null

  /** Our own OpenClaw, when the app updates it and can go back to the version before. */
  setUpdate(update: OpenClawUpdate): void {
    this.processManager.setUpdate(update)
  }

  // Process Management
  async start(): Promise<boolean> {
    const running = await this.processManager.start((mode) => this.prepareToStart(mode))
    if (!running) this.logger.addLog('❌ The assistant is not running')
    return running
  }

  /** After every successful start: the user's, a restart, and one after a crash or a repair. */
  private onGatewayRunning(): void {
    this.gatewayPort = this.processManager.getActivePort() || DEFAULT_GATEWAY_PORT
    const { mode, systemBinaryPath } = this.processManager.getGatewayModeInfo()
    // CLI commands run with the binary the gateway runs with; without a known
    // one the executor finds the system installation by itself.
    this.executor.setSystemBinary(systemBinaryPath ?? null)
    this.logger.addLog(`✅ OpenClaw runs on port ${this.gatewayPort} (${mode})`)
    // Someone else's OpenClaw decides about its plugins itself. A background service that
    // we started also counts as external, but then its program is known.
    if (mode !== 'external' || systemBinaryPath) void this.wechat.updatePlugin()
  }

  /** Bring config and credentials into a state the gateway accepts, before it reads them. */
  private async prepareToStart(detectedMode: GatewayModeInfo): Promise<void> {
    this.logger.addLog('=== Starting OpenClaw Gateway ===')

    // A Gateway that already runs belongs to someone else, and so do its settings. Only
    // what the user chose in this app is kept working.
    if (detectedMode.mode === 'external') {
      this.logger.addLog('✅ Connecting to existing OpenClaw gateway')
      if ((await this.configManager.getAppConfig())?.aiProvider) await this.configManager.reconcileActiveProvider()
      return
    }

    if (await this.configManager.configExists()) {
      this.logger.addLog('✅ Using existing OpenClaw configuration')
    } else {
      this.logger.addLog('⚠️ No OpenClaw configuration found, creating default config...')
      await this.configManager.createDefaultConfig(this.gatewayPort)
    }

    // Settings that cannot be read must not stop the start: the user has been told
    // (ConfigManager notices), and the Gateway reports or recovers.
    try {
      await this.configManager.repairGatewayRejections()
    } catch (err) {
      this.logger.addLog(`⚠️ OpenClaw settings were left unchanged: ${(err as Error)?.message ?? err}`)
    }

    // Migrate legacy `openai-codex` auth profiles + catalog entries
    // to `openai`. Upstream 2026.6 folded the standalone openai-codex
    // provider into openai; the codex harness's `.supports()` whitelist
    // now rejects anything with provider id `openai-codex`, which trips
    // chat on every upgrade where pre-2026.6 state survives.
    //
    // Upstream `openclaw doctor --fix` ships the same repair via
    // src/commands/doctor-auth.ts +
    // src/commands/doctor/shared/legacy-config-migrations.runtime.providers.ts,
    // but the desktop's DoctorManager strips `--fix` for safety so the
    // migration never fires automatically. This is the narrowly-scoped
    // mirror — see openai-codex-legacy-migration.ts for the full why.
    //
    // Idempotent: a clean tree is a silent no-op.
    try {
      const openClawHome = path.join(os.homedir(), '.openclaw')
      await runOpenaiCodexLegacyMigration(openClawHome, this.logger)
    } catch (err) {
      // Never fail the gateway boot for a migration error. The codex
      // harness will surface a clear message on the next chat attempt
      // and the user can fall back to `openclaw doctor --fix`.
      this.logger.addLog(
        `⚠️ openai-codex legacy migration skipped: ${(err as Error)?.message ?? err}`,
      )
    }

    await this.configManager.reconcileActiveProvider()
  }

  async stop(): Promise<boolean> {
    this.logger.addLog('🛑 Stopping OpenClaw gateway...')

    const result = await this.processManager.stop()

    if (result) {
      this.logger.addLog('✅ OpenClaw gateway stopped')
    } else {
      this.logger.addLog('⚠️ Failed to stop OpenClaw gateway')
    }

    return result
  }

  async restart(): Promise<boolean> {
    this.logger.addLog('🔄 Restarting OpenClaw gateway...')
    this.emitRestartStatus('restarting', 'gateway restart')

    const result = await this.processManager.restart()

    if (result) {
      this.logger.addLog('✅ OpenClaw gateway restarted successfully')
      this.emitRestartStatus('ready', 'gateway restart')
    } else {
      this.logger.addLog('⚠️ Failed to restart OpenClaw gateway')
      this.emitRestartStatus('failed', 'gateway restart')
    }

    return result
  }

  /** Before the app closes. An update of the data that is under way is completed first. */
  async cancelStart(): Promise<void> {
    await this.processManager.cancelStart()
  }

  /** The app is closing. A gateway that someone else started keeps running. */
  async shutdown(): Promise<void> {
    await this.processManager.shutdown()
  }

  private emitRestartStatus(
    status: 'queued' | 'restarting' | 'ready' | 'failed',
    reason: string,
  ): void {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send('gateway:restart-status', { status, reason })
    }
  }

  getStatus(): ProcessStatus {
    const status = this.processManager.getStatus()

    // Throttle this log to every 3 seconds
    const now = Date.now()
    if (now - this.lastStatusLogTime >= 3000) {
      console.log('[OpenClawManager] getStatus:', status)
      this.lastStatusLogTime = now
    }

    return status
  }

  getStartDetail(): ReturnType<ProcessManager['getStartDetail']> {
    return this.processManager.getStartDetail()
  }

  /** Subscribe to underlying process-manager status changes (e.g. tray menu refresh). */
  onStatusChange(fn: (status: ProcessStatus) => void): () => void {
    return this.processManager.onStatusChange(fn)
  }

  isRunning(): boolean {
    return this.processManager.isRunning()
  }

  /** False for a Gateway that someone else started. */
  isOwnRunning(): boolean {
    return this.processManager.isOwnRunning()
  }

  /**
   * True when a gateway is listening, including one this app did not start.
   * Use for "must restart to apply" decisions — see
   * ProcessManager.isGatewayReachable.
   */
  async isGatewayReachable(): Promise<boolean> {
    return this.processManager.isGatewayReachable()
  }

  getActivePort(): number {
    return this.gatewayPort
  }

  getActivePid(): number | null {
    return this.processManager.getActivePid()
  }

  /** Milliseconds since the current gateway child was spawned (0 in external mode). */
  getUptime(): number {
    return this.processManager.getUptime()
  }

  getGatewayModeInfo(): GatewayModeInfo {
    return this.processManager.getGatewayModeInfo()
  }

  getCommandExecutor(): OpenClawCommandExecutor {
    return this.executor
  }

  /**
   * The app's single ConfigManager. Its write lock is what serializes every
   * openclaw.json read-modify-write, so a second instance elsewhere would be a
   * second lock guarding the same file — i.e. no mutual exclusion at all, and
   * a channel add racing a provider switch could silently drop one of them.
   * Every caller that writes config must share this one.
   */
  getConfigManager(): ConfigManager {
    return this.configManager
  }

  async getLogs(): Promise<string[]> {
    // First, try to get actual OpenClaw gateway logs
    try {
      const result = await this.executor.executeCommand(['logs'], 5000)
      if (result) {
        // Parse the logs and combine with internal logs
        const gatewayLogs = result.split('\n').filter(line => line.trim().length > 0)

        // Combine internal desktop logs with gateway logs
        const combinedLogs = [
          ...this.logger.getLogs(), // Desktop app logs
          ...gatewayLogs.map(log => `[Gateway] ${log}`) // Gateway logs with prefix
        ]

        // Return the most recent 200 logs
        return combinedLogs.slice(-200)
      }
    } catch {
      // Expected during startup or when gateway is not ready — silently fall back
    }

    // Fallback to internal logs only
    return this.logger.getLogs()
  }
  // Channel Management (delegated to ChannelManager)
  get wechat() {
    return this.channelManager.wechat
  }

  // Agent Management (delegated to ChannelManager)
  async listAgents(): Promise<any[]> {
    const config = await this.configManager.loadConfig()
    return runningAgents(config).map((agent: any) => {
      const { primary, fallbacks } = agentModel(config, agent.id)
      return {
        id: agent.id,
        name: agent.name || agent.id,
        workspace: agent.workspace,
        agentDir: agent.agentDir,
        // Without any model in the settings, the Gateway uses its own default.
        model: primary || `openai/${defaultByokModelId('openai')}`,
        usesUsualModel: agent.id !== 'main' && !getPrimaryModel(agent),
        fallbacks,
        status: 'active',
      }
    })
  }

  async updateAgent(agentId: string, config: any): Promise<{ success: boolean; error?: string; prevModel?: string }> {
    return await this.channelManager.updateAgent(agentId, config)
  }

  // Configuration Management (delegated to ConfigManager)
  /** The Gateway notices changes to openclaw.json by itself, unless the user switched that off. */
  async applySavedConfig(): Promise<void> {
    if (!(await this.configManager.isReloadedByGateway()) && (await this.isGatewayReachable())) await this.restart()
  }

  // Doctor Management (delegated to DoctorManager)
  checkHealth(): Promise<DoctorReport> {
    return this.doctorManager.check()
  }

  createSupportFile(file: string): Promise<string> {
    return this.doctorManager.createSupportFile(file)
  }

  repair(...args: Parameters<ProcessManager['repair']>): Promise<RepairResult> {
    return this.processManager.repair(...args)
  }

  // Agent Binding Management (delegated to AgentBindingManager)
  get agentBindings() {
    return this.agentBindingManager
  }

  destroy() {
    this.processManager.destroy()
    this.channelManager.destroy()
    this.logger.destroy()
  }
}
