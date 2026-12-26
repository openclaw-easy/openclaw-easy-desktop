import * as path from 'path'
import { app } from 'electron'
import { randomBytes } from 'crypto'
import { existsSync, readdirSync } from 'fs'
import { readFile, writeFile, copyFile } from 'fs/promises'
import { PRIVATE_FILE, replaceFile } from './private-files'
import { Logger } from './logger'
import { chosenModel, type AppProviderConfig, type OwnKeyProvider } from '../../shared/appConfig'
import type { ConfigNotice } from '../../shared/configNotices'
import { setInitialCommandMode } from '../../shared/commandPermission'
import { DEFAULT_GATEWAY_PORT } from '../../shared/constants'
import { RETIRED_MODELS } from '../../shared/providerModels'
import { migrateLegacyAgentRuntime, removeOldRuntimes } from './agent-runtime-config'
import { migrateRejectedChannelFields } from './channel-config'
import { repairAppToolSettings } from './tool-settings-repair'
import { followMemorySearch, memorySearchForModel, stopFutileMemorySearch } from './memory-search-provider'
import { listAgents, ensureAgent } from './agent-roster'
import { buildAuthProfileSyncCommand } from './auth-profile-sync'
import { getPrimaryModel, joinModelRef, setFallbackModels, setPrimaryModel, splitModelRef, type ModelRef } from '../../shared/modelRef'
import { localEntry, ownKeyEntry, refreshProviderEntries } from './provider-entries'
import { replaceRetiredModels, wasReplacedByOldRepair } from './provider-choice'
import {
  ConfigFiles,
  ConfigIncludeWriteError,
  ConfigReadError,
  diffConfig,
  isStrictJson,
  revertConfig,
} from '../utils/openclaw-config-file'

function hasOtherSignIn(config: any, provider: string, profileId: string): boolean {
  const profiles: Array<[string, any]> = Object.entries(config.auth?.profiles ?? {})
  return profiles.some(([id, profile]) => profile?.provider === provider && id !== profileId)
}

interface Step {
  before: unknown
  after: unknown
}

const createGatewayToken = () => randomBytes(24).toString('hex')

/**
 * Earlier versions gave every installation the same token. Changing it is safe only
 * while no Gateway runs. A password, a proxy or "none" is the user's own choice.
 */
const needsOwnGatewayToken = ({ mode = 'token', token, password }: { mode?: string; token?: unknown; password?: unknown } = {}) => {
  if (mode !== 'token') return false
  if (!token) return !password
  return token === 'openclaw-easy-local-dev-token'
}

/** Nothing but the switch, and the privacy setting that OpenClaw may add to it. */
const isOnlySwitchedOn = ({ enabled, config = {}, ...rest }: Record<string, any>) =>
  enabled === true &&
  Object.keys(rest).length === 0 &&
  (Object.keys(config).length === 0 || JSON.stringify(config) === '{"sessionCatalog":{"enabled":false}}')

/** What a user of this build can choose, see `AppProviderConfig.aiProvider`. */
const SUPPORTED_PROVIDERS = ['account', 'byok', 'local']

const RETIRED_ORIGINS = ['http://localhost:5173', 'http://localhost:5174', 'file://', 'null']

/**
 * Owns `openclaw.json`. The file may have been written by the user, the CLI
 * or the Gateway, so:
 * - a change writes only the keys that differ; everything else stays;
 * - a file that cannot be read completely is never written;
 * - our own preferences go only into a file we create.
 */
export class ConfigManager {
  private logger?: Logger
  private configPath: string
  private appConfigPath: string
  // Serializes all writes to openclaw.json so concurrent IPC handlers
  // (e.g. config:choose-ai and channels:connect) never interleave writes
  // and corrupt the file.
  private writeLock: Promise<void> = Promise.resolve()
  // What each config object handed out by loadConfig looked like, so that
  // saving it later writes only what the caller changed.
  private readonly loaded = new WeakMap<object, unknown>()
  /** What the last choice of an AI changed, until it is taken back. */
  private lastChoice: { app: Step; openclaw?: Step } | null = null
  private notices: ConfigNotice[] = []
  private noticeListener: (notices: ConfigNotice[]) => void = () => {}
  // Runs `openclaw models auth paste-*` for credential syncs into the
  // per-agent SQLite auth store. Wired by the owner (OpenClawManager /
  // desktop app init) right after construction.
  private commandExecutor: {
    executeCommand(args: string[], timeoutMs?: number, opts?: { stdinData?: string }): Promise<string | null>
  } | null = null

  constructor(logger?: Logger) {
    this.logger = logger
    this.configPath = this.getConfigPath()
    this.appConfigPath = this.getAppConfigPath()
  }

  setCommandExecutor(executor: {
    executeCommand(args: string[], timeoutMs?: number, opts?: { stdinData?: string }): Promise<string | null>
  }): void {
    this.commandExecutor = executor
  }

  private withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeLock.then(fn)
    // Keep the lock chain alive even if fn throws, so subsequent callers still run
    this.writeLock = next.then(() => {}, () => {})
    return next
  }

  /**
   * Read, change and save openclaw.json under the write lock. Return `false`
   * from the mutator to leave the file alone. A config that does not exist yet
   * starts from {@link newConfig}.
   */
  mutateConfig(mutator: (config: any) => boolean | Promise<boolean> | void | Promise<void>): Promise<boolean> {
    return this.withWriteLock(async () => {
      const config = await this.loadConfig()
      if (!existsSync(this.configPath)) Object.assign(config, this.newConfig())
      if ((await mutator(config)) === false) return false
      await this.save(config)
      return true
    })
  }

  private newConfig(): any {
    const config = { agents: { defaults: { timeoutSeconds: 600 }, entries: { main: {} } } }
    setInitialCommandMode(config, 'ask')
    return config
  }

  getNotices(): ConfigNotice[] {
    return this.notices
  }

  onNoticesChanged(listener: (notices: ConfigNotice[]) => void): void {
    this.noticeListener = listener
  }

  dismissNotice(id: ConfigNotice['id']): void {
    if (!this.notices.some((notice) => notice.id === id)) return
    this.notices = this.notices.filter((notice) => notice.id !== id)
    this.noticeListener(this.notices)
  }

  private notify(notice: ConfigNotice): void {
    const others = this.notices.filter((existing) => existing.id !== notice.id)
    if (JSON.stringify([...others, notice]) === JSON.stringify(this.notices)) return
    this.notices = [...others, notice]
    this.noticeListener(this.notices)
  }

  private report(error: unknown): void {
    if (error instanceof ConfigReadError) {
      this.notify({ id: 'configUnreadable', params: { file: error.filePath, reason: error.reason } })
    } else if (error instanceof ConfigIncludeWriteError) {
      this.notify({ id: 'configSplitFile', params: { file: error.filePath, setting: error.settingPath } })
    }
  }

  /**
   * Navigate a dotted path into `obj`, creating intermediate plain objects
   * for any segment that is missing/null. Returns the leaf object so the
   * caller can read or assign keys on it. Does NOT overwrite existing
   * non-null values (an empty `{}` is preserved).
   *
   * Replaces the
   *   `if (!config.agents) config.agents = {}; if (!config.agents.defaults) ...`
   * boilerplate that appears in nearly every method.
   */
  private static ensurePath(obj: any, dotPath: string): any {
    const parts = dotPath.split('.')
    let cur = obj
    for (const p of parts) {
      if (cur[p] == null) cur[p] = {}
      cur = cur[p]
    }
    return cur
  }

  getAppConfigPath(): string {
    const userHome = app.getPath('home')
    // Desktop app-specific config (AI choice, voice settings, etc.)
    // Separate from OpenClaw's main config
    return path.join(userHome, '.config', 'openclaw-desktop', 'app-config.json')
  }

  getConfigPath(): string {
    return path.join(this.getOpenClawDir(), 'openclaw.json')
  }

  /**
   * Root of the OpenClaw user data directory (~/.openclaw). All path
   * resolution inside ConfigManager goes through this helper so tests
   * that mock `electron.app.getPath('home')` see a consistent root —
   * previously some call sites used `os.homedir()` directly and bypassed
   * the mock, picking up the real `$HOME` and reading prod state during
   * tests.
   */
  private getOpenClawDir(): string {
    return path.join(app.getPath('home'), '.openclaw')
  }

  /**
   * The settings as the Gateway sees them (JSON5, includes filled in), or `{}`
   * when there is no file yet. Throws ConfigReadError when the file exists but
   * cannot be read; treating that as empty would replace the user's settings.
   */
  async loadConfig(): Promise<any> {
    try {
      const config = new ConfigFiles(this.configPath).resolve()
      this.loaded.set(config, structuredClone(config))
      this.dismissNotice('configUnreadable')
      return config
    } catch (error) {
      this.report(error)
      throw error
    }
  }

  /** Writes what changed in `config` since it was loaded. Call under the write lock. */
  private async save(config: any): Promise<void> {
    try {
      const files = new ConfigFiles(this.configPath)
      const next = JSON.parse(JSON.stringify(config))
      const changes = diffConfig(this.loaded.get(config) ?? files.resolve(), next)
      if (changes.length === 0) return
      const changed = [...files.apply(changes)].sort(([file]) => (file === this.configPath ? 1 : -1))
      for (const [file, content] of changed) {
        await this.backUp(file, files.raw(file))
        await replaceFile(file, `${JSON.stringify(content, null, 2)}\n`)
      }
      this.loaded.set(config, next)
    } catch (error) {
      this.report(error)
      throw error
    }
  }

  async getAppConfig(): Promise<any | null> {
    try {
      if (!existsSync(this.appConfigPath)) {
        return null
      }
      const configData = await readFile(this.appConfigPath, 'utf-8')
      const config = JSON.parse(configData)
      // An app-config written by a build that offered a hosted provider names
      // one this build cannot authenticate to. Treat it as not chosen yet, so
      // that the app asks instead of claiming that this provider is in use.
      if (config?.aiProvider && !SUPPORTED_PROVIDERS.includes(config.aiProvider)) {
        console.log(`[ConfigManager] Unsupported aiProvider "${config.aiProvider}" in app-config — treating it as not chosen`)
        delete config.aiProvider
      }
      return config
    } catch (error) {
      console.error('Failed to read app config:', error)
      return null
    }
  }

  async saveAppConfig(config: any): Promise<void> {
    try {
      const prev = await this.getAppConfig()
      const configToWrite = { ...config }
      // Only a file from an older version still needs removeOldRuntimes.
      configToWrite.oldRuntimesRemoved ??= prev ? prev.oldRuntimesRemoved : true
      await replaceFile(this.appConfigPath, JSON.stringify(configToWrite, null, 2))
      console.log('App config saved:', this.appConfigPath)
    } catch (error) {
      console.error('Failed to save app config:', error)
      throw error
    }
  }

  /**
   * Moves settings that older versions of this app wrote and the Gateway now
   * rejects. Returns true if the file was changed.
   */
  async repairGatewayRejections(): Promise<boolean> {
    return this.mutateConfig((config) => {
      const repairs = [migrateLegacyAgentRuntime, migrateRejectedChannelFields, repairAppToolSettings]
      const moved = repairs.flatMap((repair) => repair(config).warnings)
      moved.forEach((entry) => this.logger?.addLog(`🔧 ${entry}`))
      return moved.length > 0
    })
  }

  /**
   * Keeps the last three versions of openclaw.json and the last one of an
   * included file. Rewriting drops comments, so a commented file is also kept
   * as `<file>.with-comments`.
   */
  private async backUp(file: string, raw: string | null): Promise<void> {
    if (raw === null) return
    if (!isStrictJson(raw)) {
      await writeFile(`${file}.with-comments`, raw, { encoding: 'utf-8', mode: PRIVATE_FILE })
      this.logger?.addLog(`📝 Saved a copy with your comments: ${file}.with-comments`)
    }
    try {
      if (file === this.configPath) {
        for (const [from, to] of [['.bak2', '.bak3'], ['.bak', '.bak2']]) {
          if (existsSync(file + from)) await copyFile(file + from, file + to)
        }
      }
      await copyFile(file, `${file}.bak`)
    } catch (error) {
      console.error('[ConfigManager] Failed to backup config:', error)
    }
  }

  /** Saves a config from {@link loadConfig}. Changes made in between by someone else are kept. */
  async writeConfig(config: any): Promise<void> {
    return this.withWriteLock(() => this.save(config))
  }

  async configExists(): Promise<boolean> {
    return existsSync(this.configPath)
  }

  /** False when the user told the Gateway to ignore changes to openclaw.json until it restarts. */
  async isReloadedByGateway(): Promise<boolean> {
    return (await this.loadConfig())?.gateway?.reload?.mode !== 'off'
  }

  /** First launch on a computer without OpenClaw. */
  async createDefaultConfig(gatewayPort: number): Promise<void> {
    await this.mutateConfig((config) => {
      const agents = ConfigManager.ensurePath(config, 'agents')
      agents.defaults = {
        ...agents.defaults,
        maxConcurrent: 4,
        subagents: { maxConcurrent: 8 },
      }
      config.gateway = {
        mode: 'local',
        port: gatewayPort || DEFAULT_GATEWAY_PORT,
        bind: 'loopback',
        auth: { mode: 'token', token: createGatewayToken() },
      }
    })
    this.logger?.addLog('✅ Configuration saved successfully')
  }

  async ensureGatewayConfigured(gatewayPort: number): Promise<void> {
    try {
      const changed = await this.mutateConfig((config) => {
        const gateway = ConfigManager.ensurePath(config, 'gateway')
        let hasChanges = false

        // The Gateway refuses to start here in any other mode.
        if (gateway.mode !== 'local') { gateway.mode = 'local'; hasChanges = true; console.log('[ConfigManager] Set gateway mode to local') }
        // Someone who opened their Gateway to the home network keeps that.
        if (!gateway.bind) { gateway.bind = 'loopback'; hasChanges = true }

        // Port: only set if missing. Existing port belongs to the LaunchAgent service.
        if (!gateway.port) {
          gateway.port = gatewayPort
          hasChanges = true
          console.log(`[ConfigManager] Set gateway port to ${gatewayPort}`)
        }

        // Earlier versions allowed these; the Gateway trusts this computer without them.
        const origins = gateway.controlUi?.allowedOrigins
        if (Array.isArray(origins) && origins.some((origin) => RETIRED_ORIGINS.includes(origin))) {
          gateway.controlUi.allowedOrigins = origins.filter((origin) => !RETIRED_ORIGINS.includes(origin))
          if (gateway.controlUi.allowedOrigins.length === 0) delete gateway.controlUi.allowedOrigins
          if (Object.keys(gateway.controlUi).length === 0) delete gateway.controlUi
          hasChanges = true
        }

        if (needsOwnGatewayToken(gateway.auth)) {
          gateway.auth = { ...gateway.auth, mode: 'token', token: createGatewayToken() }
          this.logger?.addLog('🔐 Created a Gateway token for this computer')
          hasChanges = true
        }
        return hasChanges
      })

      if (changed) this.logger?.addLog('🔧 Gateway configuration updated')
    } catch (error: any) {
      console.error(`[ConfigManager] Failed to ensure gateway configured: ${error.message}`)
      this.logger?.addLog(`⚠️ Failed to configure gateway automatically: ${error.message}`)
    }
  }

  /**
   * Our copy of OpenClaw comes without the packages of its Codex plugin, 367 MB. Without
   * an entry, OpenClaw switches the plugin on for every OpenAI model, and Doctor writes that
   * down. It cannot load, and OpenClaw, which also asks it for models, then lists hardly any.
   */
  async keepCodexOff(): Promise<void> {
    if (!existsSync(this.configPath)) return
    try {
      await this.mutateConfig((config) => {
        const entries = ConfigManager.ensurePath(config, 'plugins.entries')
        const { codex } = entries
        if (codex !== undefined && (!isOnlySwitchedOn(codex) || this.hasCodexOfItsOwn())) return false
        entries.codex = { ...codex, enabled: false }
      })
    } catch (error: any) {
      this.logger?.addLog(`⚠️ The Codex plugin could not be switched off: ${error.message}`)
    }
  }

  /** Codex installed with `openclaw plugins install`, which brings its packages along. */
  private hasCodexOfItsOwn(): boolean {
    const folder = this.getOpenClawDir()
    const projects = path.join(folder, 'npm', 'projects')
    return (
      existsSync(path.join(folder, 'extensions', 'codex')) ||
      (existsSync(projects) &&
        readdirSync(projects).some((project) => existsSync(path.join(projects, project, 'node_modules', '@openclaw', 'codex'))))
    )
  }

  /** The user chose what the assistant thinks with. `keyStored`: the running Gateway already has the own key. */
  async chooseAI(appConfig: AppProviderConfig, { keyStored = false } = {}): Promise<void> {
    const previous = await this.getAppConfig()
    this.lastChoice = null
    try {
      await this.saveAppConfig(appConfig)
      this.lastChoice = { app: { before: previous ?? {}, after: await this.getAppConfig() } }
      await this.applyProviderToOpenClaw(appConfig, { previous, keyStored })
    } catch (error) {
      await this.undoChooseAI().catch(() => {})
      throw error
    }
  }

  /** Takes the last {@link chooseAI} back, also for the agents it moved. */
  async undoChooseAI(): Promise<void> {
    const choice = this.lastChoice
    this.lastChoice = null
    if (!choice) return
    const { app, openclaw } = choice
    await this.saveAppConfig(revertConfig(await this.getAppConfig(), app.before, app.after))
    if (!openclaw) return
    await this.mutateConfig((config) => {
      const reverted = revertConfig(config, openclaw.before, openclaw.after) as object
      for (const key of Object.keys(config)) if (!(key in reverted)) delete config[key]
      Object.assign(config, reverted)
    })
  }

  /**
   * Writes the user's choice to openclaw.json. The model is written as picked:
   * the Gateway knows far more models than our lists, and it reports one it
   * cannot use.
   */
  async applyProviderToOpenClaw(
    appConfig: AppProviderConfig,
    { previous, keyStored = false }: { previous?: AppProviderConfig | null; keyStored?: boolean } = {},
  ): Promise<void> {
    const chosen = chosenModel(appConfig)
    if (!chosen) return
    const isOwnKey = appConfig.aiProvider === 'byok'
    await this.mutateConfig((config) => {
      const unchanged = structuredClone(config)
      const providers = ConfigManager.ensurePath(config, 'models.providers')
      const defaults = ConfigManager.ensurePath(config, 'agents.defaults')
      // A sign-in has already changed the default when we get here.
      const lastChoice = appConfig.aiProvider === 'account' && previous ? chosenModel(previous) : null
      const before = lastChoice ? joinModelRef(lastChoice) : getPrimaryModel(defaults)

      if (appConfig.aiProvider !== 'account') {
        providers[chosen.provider] = this.providerEntry(appConfig, chosen, providers[chosen.provider])
      }
      const ownKeyProfile = `${chosen.provider}:default`
      if (isOwnKey && hasOtherSignIn(config, chosen.provider, ownKeyProfile)) chosen.profile = ownKeyProfile
      const model = joinModelRef(chosen)
      setPrimaryModel(defaults, model)
      const { backupModel } = appConfig
      if (backupModel !== undefined) setFallbackModels(defaults, backupModel && backupModel !== model ? [backupModel] : [])

      followMemorySearch(config, memorySearchForModel(before))

      // Agents with a model of their own keep it, unless the user is leaving
      // that provider, or the sign-in the model is tied to.
      const left = splitModelRef(before)?.provider
      this.moveAgents(config, model, (current) =>
        current.provider === chosen.provider
          ? current.profile !== undefined && current.profile !== chosen.profile
          : current.provider === left,
      )
      if (this.lastChoice) this.lastChoice.openclaw = { before: unchanged, after: structuredClone(config) }
    })

    console.log(`[ConfigManager] Applied provider=${appConfig.aiProvider} to openclaw.json`)

    // A key in the SQLite auth store outranks the one written above.
    if (isOwnKey && appConfig.byok && !keyStored) {
      const { provider, apiKeys } = appConfig.byok
      await this.storeApiKey(provider, apiKeys?.[provider as keyof typeof apiKeys] || '')
    }
  }

  private providerEntry(appConfig: AppProviderConfig, chosen: { provider: string }, existing: any): any {
    if (appConfig.aiProvider === 'local') return localEntry(existing)
    const id = chosen.provider as OwnKeyProvider
    return ownKeyEntry(id, existing, appConfig.byok?.apiKeys?.[id])
  }

  /** Lets agents use the default, `model`, instead of a model of their own. */
  private moveAgents(config: any, model: string, shouldMove: (current: ModelRef) => boolean): void {
    for (const { id, ...entry } of listAgents(config)) {
      const current = splitModelRef(getPrimaryModel(entry))
      if (!current || !shouldMove(current)) continue
      const agent = ensureAgent(config, id)
      if (agent.model.fallbacks) agent.model = { fallbacks: agent.model.fallbacks }
      else delete agent.model
      this.logger?.addLog(`⚠️ Agent "${id}" used ${current.provider}/${current.model}; it now uses ${model}.`)
    }
  }

  /**
   * At start: puts right what would keep the chosen provider from answering.
   * openclaw.json may have been changed outside the app since, so a default
   * model that is not ours stays.
   */
  async reconcileActiveProvider(): Promise<void> {
    try {
      await this.mutateConfig((config) => {
        const refreshed = refreshProviderEntries(config)
        // Another search provider waits until the user switches.
        return stopFutileMemorySearch(config) || refreshed
      })

      const appConfig = await this.getAppConfig()
      if (appConfig && !appConfig.oldRuntimesRemoved) {
        await this.mutateConfig(removeOldRuntimes)
        await this.saveAppConfig({ ...appConfig, oldRuntimesRemoved: true })
      }
      await this.leaveRetiredModels(appConfig)
      const chosen = appConfig ? chosenModel(appConfig) : null
      if (!chosen) return

      const config = await this.loadConfig()
      const current = getPrimaryModel(config.agents?.defaults)
      if (wasReplacedByOldRepair(chosen, current)) {
        await this.applyProviderToOpenClaw(appConfig)
        const model = `${chosen.provider}/${chosen.model}`
        await this.mutateConfig((latest) =>
          this.moveAgents(latest, model, (agent) => joinModelRef(agent) === current),
        )
        this.notify({ id: 'modelRestored', params: { chosen: model, replaced: current! } })
      } else if (this.isChosenProviderBroken(appConfig, config)) {
        this.logger?.addLog(`🔧 The settings of "${appConfig.aiProvider}" were missing; writing them again`)
        await this.applyProviderToOpenClaw(appConfig)
      }
    } catch (err: any) {
      // Never block gateway boot on a reconcile failure.
      console.warn('[ConfigManager] reconcileActiveProvider failed:', err?.message ?? err)
      this.logger?.addLog(`⚠️ Provider reconcile skipped: ${err?.message ?? err}`)
    }
  }

  private async leaveRetiredModels(appConfig: any): Promise<void> {
    let retired: string[] = []
    await this.mutateConfig((config) => (retired = replaceRetiredModels(config)).length > 0)
    for (const model of retired) {
      const successor = RETIRED_MODELS[model]
      this.notify({ id: 'modelRetired', params: { retired: model, successor } })
      if (appConfig?.aiProvider === 'byok' && `${appConfig.byok?.provider}/${appConfig.byok?.model}` === model) {
        appConfig.byok.model = splitModelRef(successor)!.model
        await this.saveAppConfig({ ...appConfig, oldRuntimesRemoved: true })
      }
    }
  }

  /** A model of the chosen provider is in use, but its entry is missing. */
  private isChosenProviderBroken(appConfig: AppProviderConfig, config: any): boolean {
    const chosen = chosenModel(appConfig)
    const current = splitModelRef(getPrimaryModel(config.agents?.defaults))
    if (!chosen || appConfig.aiProvider === 'account' || current?.provider !== chosen.provider) return false
    return !config.models?.providers?.[chosen.provider]
  }

  /**
   * Stores an own key in the Gateway's credential store, the per-agent SQLite
   * database. Keys there OUTRANK `models.providers.<id>.apiKey` in
   * openclaw.json, so an old one would win until it is replaced here. The CLI
   * is the only supported way in: it locks the store, declares the profile in
   * openclaw.json and tells a running Gateway. The key goes in through stdin.
   */
  private async storeApiKey(provider: string, apiKey: string): Promise<void> {
    const command = buildAuthProfileSyncCommand({ provider, apiKey })
    if (!command) return
    await this.runCommand(command.args, command.stdinData)
    console.log(`[ConfigManager] Stored the ${provider} API key in the agent auth store`)
  }

  private async runCommand(args: string[], stdinData?: string): Promise<void> {
    if (!this.commandExecutor) {
      // Credentials that never reach the SQLite store fail later as
      // misleading provider 401s — surface the wiring bug immediately.
      throw new Error('[ConfigManager] Cannot change stored credentials: no command executor wired')
    }
    // The CLI also changes openclaw.json, so wait for our own writes.
    await this.withWriteLock(async () => {
      await this.commandExecutor!.executeCommand(args, 30000, { stdinData })
    })
  }
}
