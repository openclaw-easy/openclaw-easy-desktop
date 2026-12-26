import { app, shell, BrowserWindow, ipcMain, Menu, Notification, Tray, nativeImage, session, type WebContents } from 'electron'
import { dirname, join } from 'path'
import * as os from 'os'
import { existsSync, mkdirSync, statSync, renameSync, appendFileSync } from 'fs'
// Inline replacements for @electron-toolkit/utils to avoid pnpm require('electron') resolution issues
const is = { dev: !app.isPackaged }
const electronApp = {
  setAppUserModelId(id: string) {
    if (process.platform === 'win32') app.setAppUserModelId(is.dev ? process.execPath : id)
  }
}
const optimizer = {
  watchWindowShortcuts(window: BrowserWindow) {
    window.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return
      if (is.dev && input.code === 'F12') {
        window.webContents.isDevToolsOpened()
          ? window.webContents.closeDevTools()
          : window.webContents.openDevTools({ mode: 'undocked' })
      }
      if (!is.dev) {
        if (input.code === 'KeyR' && (input.control || input.meta)) event.preventDefault()
        if (input.code === 'KeyI' && (input.alt && input.meta || input.control && input.shift)) event.preventDefault()
      }
    })
  }
}
import icon from '../../resources/icons/icon.png?asset'
// Base path only — the @2x/@3x siblings must ship alongside it (see createTray).
import lobsterTrayIcon from '../../resources/icons/lobster-tray.png?asset'
import lobsterDockIcon from '../../resources/icons/lobster-dock.png?asset'
import { registerMacHandlers, setupMacDockIcon } from './index-mac.js'
import { registerWindowsHandlers } from './index-windows.js'
import { OpenClawManager } from './openclaw-manager.js'
import type { ProcessStatus } from './process-manager'
import { getOpenClawBundle } from './openclaw-bundle'
import { DataBackups, NotEnoughSpaceError, type RunOpenClaw } from './data-backups'
import { makePrivate } from './managers/private-files'
import { deviceKey, type DeviceKey } from './managers/device-key'
import type { RestoreProblem } from '../shared/dataBackup'
import { ConfigManager } from './managers/config-manager'
import { AccessControlManager } from './managers/access-control-manager'
import { ChatAppConnector } from './managers/chat-app-connector'
import type { AgentBinding } from '../shared/agentRouting'
import { WECHAT_ID } from '../shared/chatApps'
import type { AccessChange } from '../shared/channelAccess'
import type { AppProviderConfig } from '../shared/appConfig'
import type { ConfigNotice } from '../shared/configNotices'
import type { SpeechResult } from '../shared/speech'
import { readGatewaySecret } from './utils/openclaw-config-file'
import { AppUpdater, isNewerSemver } from './managers/app-updater'
import { ModelManager, modelFolder } from './model-manager.js'
import { EnvironmentManager } from './environment-manager.js'
import { ToolsManager } from './tools-manager.js'
import type { ToolSwitch } from '../shared/toolSettings'
import { SettingsManager } from './managers/settings-manager.js'
import { WorkspaceManager } from './managers/workspace-manager'
import { chooseSpeechService, SttManager } from './managers/stt-manager'
import { DEFAULT_GATEWAY_PORT } from '../shared/constants'
import { WhisperServerManager } from './managers/whisper-server-manager'
import { TelemetryManager } from './managers/telemetry-manager'
import { openDashboard } from './open-dashboard'
import { fetchLatestRelease } from './release-feed'
import { getVendoredCoreRoot } from './vendored-core-root'
import { safeOpenExternal } from './safe-open-external'
import { saveChatFile } from './save-chat-file'

// Set app name as early as possible — before any async work or class construction.
// This controls the macOS dock tooltip and Windows taskbar label in both dev and
// production. Calling it here (module scope) ensures it fires before whenReady().
app.setName('Openclaw Easy')

// ── File logging ─────────────────────────────────────────────────────────────
// Intercepts console.log/error/warn and writes timestamped lines to
//   <app.getPath('logs')>/main.log
// On Windows: C:\Users\<user>\AppData\Roaming\Openclaw Easy\logs\main.log
// On macOS:   ~/Library/Logs/Openclaw Easy/main.log
function setupFileLogging() {
  let logFile: string
  try {
    const logsDir = app.getPath('logs')
    if (!existsSync(logsDir)) {
      mkdirSync(logsDir, { recursive: true })
    }
    logFile = join(logsDir, 'main.log')

    // Rotate if larger than 5 MB
    try {
      if (existsSync(logFile) && statSync(logFile).size > 5 * 1024 * 1024) {
        renameSync(logFile, join(logsDir, 'main.old.log'))
      }
    } catch { /* ignore rotation errors */ }

    appendFileSync(logFile, `\n--- App started ${new Date().toISOString()} ---\n`)
    console.log(`[FileLogging] Writing logs to: ${logFile}`)
  } catch {
    return // If we can't open the log file, don't break the app
  }

  const write = (level: string, args: unknown[]) => {
    try {
      const line = `[${new Date().toISOString()}] [${level}] ${args.map(a =>
        typeof a === 'string' ? a : JSON.stringify(a)
      ).join(' ')}\n`
      appendFileSync(logFile, line)
    } catch { /* ignore write errors */ }
  }

  const origLog   = console.log.bind(console)
  const origError = console.error.bind(console)
  const origWarn  = console.warn.bind(console)

  console.log   = (...args) => { origLog(...args);   write('LOG',   args) }
  console.error = (...args) => { origError(...args); write('ERROR', args) }
  console.warn  = (...args) => { origWarn(...args);  write('WARN',  args) }
}

class OpenclawEasyApp {
  private mainWindow: BrowserWindow | null = null
  private tray: Tray | null = null
  private awayNotification: Notification | null = null
  // An in-flight stop or restart, during which the tray menu offers neither.
  // ProcessStatus has no word for them; it does have 'starting'.
  private trayTransition: 'stopping' | 'restarting' | null = null
  isQuitting = false
  /** Reported by the window. */
  private unsavedText = false
  private closeAnyway: (() => void) | null = null
  private openClawManager: OpenClawManager
  private configManager: ConfigManager
  private accessControlManager: AccessControlManager
  private chatAppConnector: ChatAppConnector
  private modelManager: ModelManager
  private environmentManager: EnvironmentManager
  private toolsManager: ToolsManager
  private settingsManager: SettingsManager
  private workspaceManager: WorkspaceManager
  private sttManager: SttManager
  private appUpdater: AppUpdater
  private whisperServerManager: WhisperServerManager
  telemetryManager: TelemetryManager
  private dataBackups: DataBackups

  constructor() {
    this.openClawManager = new OpenClawManager()
    // Share the manager's ConfigManager rather than building a second one:
    // both write ~/.openclaw/openclaw.json, and two instances mean two
    // independent write locks, so an IPC config:save here could clobber a
    // channel add or skill toggle made through the manager's half of the app.
    // It arrives with the platform executor already set, so credential syncs
    // still reach the OpenClaw CLI.
    this.configManager = this.openClawManager.getConfigManager()
    const executor = this.openClawManager.getCommandExecutor()
    this.accessControlManager = new AccessControlManager(this.configManager)
    this.chatAppConnector = new ChatAppConnector(this.configManager)
    this.modelManager = new ModelManager()
    this.environmentManager = new EnvironmentManager()
    this.toolsManager = new ToolsManager(this.configManager)
    this.dataBackups = new DataBackups(dirname(this.configManager.getConfigPath()), join(getOpenClawBundle().getEasyHome(), 'backups'))
    this.settingsManager = new SettingsManager()
    this.workspaceManager = new WorkspaceManager(
      [app.isPackaged ? getOpenClawBundle().getResourceDir() : getVendoredCoreRoot()].map((root) =>
        join(root, 'docs', 'reference', 'templates')),
      app.getPath('home'),
    )
    this.sttManager = new SttManager()
    this.whisperServerManager = new WhisperServerManager()
    this.appUpdater = new AppUpdater({
      getWindow: () => this.mainWindow,
      isEnabled: async () => (await this.settingsManager.getSettings()).autoUpdate,
      isPackaged: app.isPackaged,
      currentVersion: app.getVersion(),
      beforeInstall: () => this.prepareToInstallUpdate(),
      onInstallFailed: () => this.resumeAfterFailedInstall(),
    })
    this.appUpdater.init()
    this.telemetryManager = new TelemetryManager(this.configManager, this.settingsManager)
    this.openClawManager.onStatusChange((status) => this.rememberAssistant(status))
  }

  async initialize() {
    await app.whenReady()

    // Set up file logging as early as possible so all subsequent logs are captured
    setupFileLogging()
    for (const dir of [dirname(this.configManager.getConfigPath()), dirname(this.configManager.getAppConfigPath()), app.getPath('logs')]) {
      makePrivate(dir)
    }

    // Set app user model id for windows
    electronApp.setAppUserModelId('com.openclaw-easy.app')

    // macOS dev dock icon — handled in index-mac.ts
    if (process.platform === 'darwin' && is.dev) {
      setupMacDockIcon(lobsterDockIcon)
    }

    // Default open or close DevTools by F12 in development
    // and ignore CommandOrControl + R in production.
    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window)
    })

    this.createMainWindow()
    this.createTray()
    this.setupIPCHandlers()

    // Initialize environment variables based on current configuration
    await this.initializeEnvironment()

    // Apply startup settings (start on boot, etc.)
    await this.settingsManager.applyStartupSettings()

    // A no-op in this build, see telemetry-manager.ts
    this.telemetryManager.start()

    // Eagerly extract the bundled runtime in the background so onboarding,
    // gateway start, and any spawned openclaw command all see ~/.openclaw-easy/app
    // ready immediately. ensureInstalled() is single-flight, so the gateway
    // start path will await this same promise instead of racing.
    if (app.isPackaged) {
      const bundle = getOpenClawBundle()
      bundle.onSetupState = (state) => this.mainWindow?.webContents.send('bundle:status', state)
      bundle.beforeReplace = (version) => this.saveDataCopy(version)
      this.openClawManager.setUpdate({ isUnproven: () => bundle.isUnproven(), goBack: () => this.goBackToEarlierOpenClaw() })
      this.openClawManager.onStatusChange((status) => { if (status === 'running') void bundle.keepUpdate() })
      bundle.ensureInstalled((msg) => console.log(`[OpenclawEasyApp] ${msg}`)).catch((err: unknown) => {
        // The file log serializes a bare Error to `{}`, so write out the reason.
        const detail = err instanceof Error ? (err.stack ?? err.message) : String(err)
        console.error(`[OpenclawEasyApp] Bundle pre-install failed: ${detail}`)
      })
    }

    void this.startAssistantAtLaunch()

    app.on('activate', () => {
      // On macOS, re-create a window when dock icon is clicked
      if (BrowserWindow.getAllWindows().length === 0) {
        this.createMainWindow()
      } else {
        this.mainWindow?.show()
      }
    })
  }

  /** True when the window asks the person first. `close` runs once they agree to lose their text. */
  asksBeforeClosing(close: () => void): boolean {
    if (!this.unsavedText || this.isQuitting) return false
    this.closeAnyway = close
    this.focusMainWindow()
    this.mainWindow?.webContents.send('app:ask-before-closing')
    return true
  }

  /** Bring the existing window to front. */
  focusMainWindow() {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      if (this.mainWindow.isMinimized()) { this.mainWindow.restore() }
      this.mainWindow.show()
      this.mainWindow.focus()
    }
  }

  /**
   * Show a Gateway that already runs as online, and start our own for people who
   * chose that. Not awaited: a start can take minutes, and the app is usable.
   */
  private async startAssistantAtLaunch() {
    try {
      const wanted = await this.settingsManager.shouldStartAssistantAtLaunch()
      if (!wanted && !(await this.openClawManager.isGatewayReachable())) return
      if (await this.openClawManager.start()) await this.autoStartWhisperServer()
    } catch (error) {
      console.error('[OpenclawEasyApp] Could not start the assistant with the app:', error)
    }
  }

  /**
   * Before an update or a repair changes the data. With too little free space neither
   * may go on; after any other failure they do, since OpenClaw also keeps the original
   * of each database it changes.
   */
  private async saveDataCopy(version: string, run: RunOpenClaw = (args) => getOpenClawBundle().run(args)): Promise<string | null> {
    try {
      return (await this.dataBackups.create(run, version))?.id ?? null
    } catch (error) {
      if (error instanceof NotEnoughSpaceError) throw error
      console.error('[OpenclawEasyApp] No copy of the data was saved:', error)
      return null
    }
  }

  private async goBackToEarlierOpenClaw(): Promise<boolean> {
    try {
      await getOpenClawBundle().goBack((run, copy) => this.dataBackups.restore(run, copy))
    } catch (error) {
      console.error('[OpenclawEasyApp] Could not go back to the earlier OpenClaw:', error)
      return false
    }
    await this.beginAgain(true)
    return true
  }

  private deviceKey(): DeviceKey {
    return deviceKey(join(dirname(this.configManager.getConfigPath()), 'desktop_device_key.json'))
  }

  private async restoreDataCopy(id: string): Promise<{ problem?: RestoreProblem }> {
    const wasOn = this.isAssistantOn()
    await this.openClawManager.stop()
    if (await this.openClawManager.isGatewayReachable()) return { problem: 'inUse' }
    try {
      await this.dataBackups.restore((args) => getOpenClawBundle().run(args), id)
    } catch (error) {
      console.error('[OpenclawEasyApp] Could not go back to a copy of the data:', error)
      if (wasOn) void this.openClawManager.start()
      return { problem: 'failed' }
    }
    await this.beginAgain(wasOn)
    return {}
  }

  /**
   * So that the next start of the app brings the assistant back. Saved as it starts and
   * stops: Windows does not tell us when it shuts down, and a crash tells nobody.
   */
  private rememberAssistant(status: ProcessStatus) {
    if (this.isQuitting || (status !== 'running' && status !== 'stopped')) return
    this.settingsManager
      .updateSettings({ resumeAssistant: this.openClawManager.isOwnRunning() })
      .catch((error) => console.error('[OpenclawEasyApp] Could not save whether the assistant is on:', error))
  }

  private isAssistantOn(): boolean {
    return ['running', 'starting'].includes(this.openClawManager.getStatus())
  }

  /** Most of the app has read the data that was replaced. */
  private async beginAgain(resumeAssistant: boolean) {
    await this.settingsManager.updateSettings({ resumeAssistant })
    this.isQuitting = true
    app.relaunch()
    app.quit()
  }

  /** The installer needs our windows closed and, on Windows, our files not in use. */
  private async prepareToInstallUpdate() {
    await this.settingsManager.updateSettings({ resumeAssistant: this.isAssistantOn() })
    // Otherwise closing the window only hides it, which cancels the restart.
    this.isQuitting = true
    await stopServices()
  }

  private resumeAfterFailedInstall() {
    this.isQuitting = false
    void this.startAssistantAtLaunch()
  }

  private createMainWindow() {
    // Brand-refresh: enable native window vibrancy on macOS (frosted blur
    // behind the sidebar) and Mica on Windows 11. Falls back gracefully on
    // older OS — Electron ignores the option silently. Setting
    // `backgroundColor: '#00000000'` is required so the renderer's tinted
    // surfaces composite over the system blur instead of an opaque fill.
    const isDarwin = process.platform === 'darwin'
    const isWindows = process.platform === 'win32'

    this.mainWindow = new BrowserWindow({
      width: 1320,
      height: 800,
      minWidth: 990,
      minHeight: 600,
      show: false,
      autoHideMenuBar: true,
      frame: isWindows,
      transparent: false,
      titleBarStyle: isDarwin ? 'hiddenInset' : 'hidden',
      // Windows draws its own minimise, maximise and close buttons here. The page
      // keeps `titlebar-area-height` free for them. The grey shows on light and dark.
      titleBarOverlay: isWindows ? { color: '#00000000', symbolColor: '#808080', height: 32 } : undefined,
      trafficLightPosition: isDarwin ? { x: 20, y: 20 } : undefined,
      icon: nativeImage.createFromPath(icon),
      // macOS: 'under-window' lets the OS blur whatever's behind us.
      vibrancy: isDarwin ? 'under-window' : undefined,
      visualEffectState: isDarwin ? 'active' : undefined,
      // Windows 11: Mica gives a similar subtle backdrop blur effect.
      backgroundMaterial: isWindows ? 'mica' : undefined,
      // When vibrancy/Mica is active, set a transparent background so
      // the system effect shows through. Other platforms keep an opaque
      // fill to avoid render artifacts.
      backgroundColor: isDarwin || isWindows ? '#00000000' : undefined,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })

    // Voice input and the copy buttons, for our own page only.
    const mayUse = (contents: WebContents | null, permission: string) =>
      contents !== null && contents === this.mainWindow?.webContents && ['media', 'clipboard-sanitized-write'].includes(permission)
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => callback(mayUse(contents, permission)))
    session.defaultSession.setPermissionCheckHandler((contents, permission) => mayUse(contents, permission))

    // Pass mainWindow reference to managers for IPC events
    this.openClawManager.setMainWindow(this.mainWindow)
    this.whisperServerManager.setMainWindow(this.mainWindow)

    this.mainWindow.on('ready-to-show', () => {
      this.mainWindow?.show()

      // Delayed update check (let UI fully load first)
      setTimeout(async () => {
        const checkForUpdate = async () => {
          const settings = await this.settingsManager.getSettings()
          if (!settings.autoUpdate) return
          if (app.isPackaged) {
            // AppUpdater emits app:update-available itself, so the banner only
            // offers an update that can actually be downloaded and installed.
            await this.appUpdater.check()
            return
          }
          const data = await fetchLatestRelease()
          const current = app.getVersion()
          if (isNewerSemver(data.version, current)) {
            this.mainWindow?.webContents.send('app:update-available', {
              hasUpdate: true,
              currentVersion: current,
              latestVersion: data.version,
              releaseDate: data.releaseDate,
              downloads: data.downloads,
            })
          }
        }

        try {
          await checkForUpdate()
        } catch {
          // Retry once after 30s on failure
          console.warn('[App] Update check failed, retrying in 30s...')
          setTimeout(async () => {
            try {
              await checkForUpdate()
            } catch {
              console.warn('[App] Update check retry failed')
            }
          }, 30000)
        }
      }, 5000)
    })

    // Handle window close - respect minimize-to-tray setting.
    // IMPORTANT: event.preventDefault() must be called synchronously —
    // an async handler defers it past the event dispatch, so the window
    // closes before preventDefault takes effect (especially on Windows).
    this.mainWindow.on('close', (event) => {
      if (this.isQuitting) return
      if (this.settingsManager.getMinimizeToTraySync()) {
        event.preventDefault()
        this.mainWindow?.hide()
      } else if (this.asksBeforeClosing(() => this.mainWindow?.close())) {
        event.preventDefault()
      }
    })

    // A window that cannot answer must not keep the app from closing.
    this.mainWindow.on('unresponsive', () => { this.unsavedText = false })
    this.mainWindow.webContents.on('render-process-gone', () => { this.unsavedText = false })

    this.mainWindow.on('closed', () => {
      this.unsavedText = false
      this.openClawManager.setMainWindow(null)
      this.whisperServerManager.setMainWindow(null)
      this.mainWindow = null
    })

    this.mainWindow.webContents.setWindowOpenHandler((details) => {
      // Route through the validator — pre-2026-06-17 this passed
      // details.url straight to shell.openExternal with no protocol
      // check, the same hole audit W2 flagged on the IPC handler.
      void safeOpenExternal(details.url)
      return { action: 'deny' }
    })

    // Defense-in-depth: never let the app window navigate away from its own
    // renderer. A stray link/form/JS navigation would tear down the React tree
    // + WebSocket and brick the app; route http(s) to the external browser and
    // block everything else. Pairs with the renderer-side link handler.
    this.mainWindow.webContents.on('will-navigate', (event, url) => {
      const current = this.mainWindow?.webContents.getURL() ?? ''
      if (url !== current) {
        event.preventDefault()
        void safeOpenExternal(url)
      }
    })

    // The gateway (upstream 2026.7+) validates the browser Origin header on
    // WS connect and rejects unparseable origins BEFORE consulting the
    // gateway.controlUi.allowedOrigins allowlist. The built renderer loads
    // from file://, so Chromium sends Origin "file://"/"null" — unparseable →
    // CONTROL_UI_ORIGIN_NOT_ALLOWED and chat can never connect (packaged app
    // included, not just e2e). Rewrite Origin to a loopback origin for
    // gateway-bound WS requests; the gateway trusts loopback origins from
    // local socket clients (origin-check.ts "local-loopback" rule).
    // NOTE: Electron keeps ONE onBeforeSendHeaders listener per session —
    // registering another anywhere silently replaces this one and kills
    // chat. If another rewrite is ever needed, merge it into this handler.
    this.mainWindow.webContents.session.webRequest.onBeforeSendHeaders(
      { urls: ['ws://localhost/*', 'ws://127.0.0.1/*'] },
      (details, callback) => {
        const requestHeaders = { ...details.requestHeaders }
        for (const key of Object.keys(requestHeaders)) {
          if (key.toLowerCase() === 'origin') delete requestHeaders[key]
        }
        requestHeaders['Origin'] = 'http://localhost'
        callback({ requestHeaders })
      }
    )

    // HMR for renderer based on electron-vite cli.
    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      this.mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
    } else {
      this.mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
    }
  }

  private createTray() {
    // Load the 22pt menu-bar icon by its base path. createFromPath picks up the
    // sibling @2x/@3x files automatically, so the image carries a real
    // representation per scale factor.
    //
    // Do NOT go back to `.resize({width: 22, height: 22})` on a single large
    // PNG: that produces a 1x-only bitmap, which macOS then upscales on a
    // Retina display. The result is a washed-out blur that reads as the wrong
    // icon entirely — which is exactly how this looked before.
    const trayIconImage = nativeImage.createFromPath(lobsterTrayIcon)
    this.tray = new Tray(trayIconImage)

    this.refreshTrayMenu()

    // Rebuild the menu whenever the gateway transitions (running ↔ stopped/error).
    this.openClawManager.onStatusChange(() => this.refreshTrayMenu())

    this.tray.on('double-click', () => {
      if (this.mainWindow) {
        this.mainWindow.show()
        this.mainWindow.focus()
      } else {
        this.createMainWindow()
      }
    })
  }

  private refreshTrayMenu() {
    if (!this.tray) return
    const status = this.openClawManager.getStatus()
    const isRunning = status === 'running'
    const isStarting = status === 'starting' && this.trayTransition === null
    const transitioning = this.trayTransition !== null
    const port = this.openClawManager.getActivePort()

    // ── Labels ──
    // Transition labels swap in an "…ing" suffix while a start/stop is in
    // flight so the user knows their click was received. The Restart label
    // also flips to "Restarting…" so the disabled state has an explanation.
    // Each action carries a leading emoji so the menu reads glanceably
    // (the action-glyph is the first thing the eye lands on, then the verb).
    const startLabel = isStarting ? '▶ Starting…' : '▶ Start Assistant'
    const stopLabel =
      this.trayTransition === 'stopping' ? '⏹ Stopping…' : '⏹ Stop Assistant'
    const restartLabel =
      this.trayTransition === 'restarting' ? '🔄 Restarting…' : '🔄 Restart Assistant'

    // ── Status row text ──
    // U+25CF BLACK CIRCLE for running, U+25CB WHITE CIRCLE for stopped —
    // gives a glanceable color-free indicator that survives template-image
    // rendering on macOS dark/light menubars.
    const statusBullet = transitioning || isStarting ? '…' : isRunning ? '●' : '○'
    const statusText = this.trayTransition === 'stopping'
      ? 'Stopping…'
      : this.trayTransition === 'restarting'
        ? 'Restarting…'
        : isStarting
          ? 'Starting…'
          : isRunning
            ? `Running on :${port || '?'}`
            : 'Stopped'

    const contextMenu = Menu.buildFromTemplate([
      // Header: app name + shipped version. Sourced from package.json via
      // app.getVersion() so it can never drift from the actual binary.
      // No 🦞 emoji here — the brand mark is the 3D lobster image; the raw
      // emoji is the retired old-style logo (see ui/brand-lobster.tsx).
      { label: `Openclaw Easy v${app.getVersion()}`, type: 'normal', enabled: false },
      { label: `${statusBullet} ${statusText}`, type: 'normal', enabled: false },
      { type: 'separator' },
      {
        label: '✨ Open Dashboard',
        type: 'normal',
        click: () => {
          if (this.mainWindow) {
            this.mainWindow.show()
            this.mainWindow.focus()
          } else {
            this.createMainWindow()
          }
        },
      },
      { type: 'separator' },
      // Show BOTH Start and Stop at all times; disable the inapplicable one.
      // (Was: hide one entirely.) The launcher.py pattern is more
      // discoverable — the user always sees what actions exist.
      {
        label: startLabel,
        type: 'normal',
        enabled: !transitioning && !isRunning && !isStarting,
        click: () => void this.openClawManager.start(),
      },
      {
        label: stopLabel,
        type: 'normal',
        enabled: !transitioning && (isRunning || isStarting),
        click: async () => {
          if (this.trayTransition !== null) return
          this.trayTransition = 'stopping'
          this.refreshTrayMenu()
          try {
            await this.openClawManager.stop()
          } finally {
            this.trayTransition = null
            this.refreshTrayMenu()
          }
        },
      },
      {
        label: restartLabel,
        type: 'normal',
        // Only meaningful when the gateway is currently running; otherwise
        // Start is the right action.
        enabled: !transitioning && isRunning,
        click: async () => {
          if (this.trayTransition !== null) return
          this.trayTransition = 'restarting'
          this.refreshTrayMenu()
          try {
            await this.openClawManager.restart()
          } finally {
            this.trayTransition = null
            this.refreshTrayMenu()
          }
        },
      },
      { type: 'separator' },
      {
        label: '📁 Show Logs Folder',
        type: 'normal',
        click: () => {
          // ~/.openclaw/logs/ holds gateway.log / gateway.err.log and the
          // stability/ bundles. shell.openPath opens it in the OS file
          // manager; resolved against userHome so it works across platforms.
          shell.openPath(join(app.getPath('home'), '.openclaw', 'logs'))
        },
      },
      { type: 'separator' },
      {
        label: '🚪 Quit',
        type: 'normal',
        click: () => {
          app.quit()
        },
      },
    ])

    this.tray.setToolTip(`Openclaw Easy — ${statusText}`)
    this.tray.setContextMenu(contextMenu)
  }

  private setupIPCHandlers() {
    // OpenClaw process management
    ipcMain.handle('openclaw:start', () => this.openClawManager.start())

    ipcMain.handle('openclaw:stop', async () => {
      this.trayTransition = 'stopping'
      this.refreshTrayMenu()
      try {
        return await this.openClawManager.stop()
      } finally {
        this.trayTransition = null
        this.refreshTrayMenu()
      }
    })

    ipcMain.handle('openclaw:status', async () => {
      const status = this.openClawManager.getStatus()
      const modeInfo = this.openClawManager.getGatewayModeInfo()
      const uptimeMs = this.openClawManager.getUptime()
      return {
        isRunning: status === 'running',
        // Explicit status field so the renderer can distinguish
        // 'error' (gateway failed to start / gave up after retries)
        // from 'stopped' (clean stop). The legacy isRunning boolean
        // collapsed all non-running states.
        status,
        ...this.openClawManager.getStartDetail(),
        setup: app.isPackaged ? getOpenClawBundle().getSetupState() : undefined,
        port: this.openClawManager.getActivePort(),
        // Real PID when we own the process (bundled/system modes), null in
        // external mode. The renderer should hide the PID line when this is
        // null instead of falling back to a misleading "Active" placeholder.
        pid: this.openClawManager.getActivePid(),
        gatewayMode: modeInfo.mode,
        // Seconds of uptime since the current child was spawned (0 in
        // external mode where we don't own the process). The renderer
        // formats this for display.
        uptime: status === 'running' && uptimeMs > 0 ? Math.floor(uptimeMs / 1000) : undefined,
        version: app.getVersion()
      }
    })

    ipcMain.handle('openclaw:logs', async () => {
      return this.openClawManager.getLogs()
    })

    ipcMain.handle('gateway:open-dashboard', () => {
      const executor = this.openClawManager.getCommandExecutor()
      return openDashboard((args, timeoutMs) => executor.executeCommand(args, timeoutMs))
    })

    ipcMain.handle('gateway:get-token', async () => {
      const start = Date.now()
      console.log('[Gateway] gateway:get-token called')
      try {
        const token = readGatewaySecret(await this.configManager.loadConfig()) ?? null
        console.log(`[Gateway] gateway:get-token resolved in ${Date.now() - start}ms (token: ${token ? 'present' : 'null'})`)
        return token
      } catch (error) {
        console.error(`[Gateway] gateway:get-token failed in ${Date.now() - start}ms:`, error)
        return null
      }
    })

    // Ed25519 device identity for gateway auth (renderer lacks Web Crypto Ed25519 in Electron 28).
    // Signs the V3 payload required by post-2026.5 openclaw gateway.
    // platform + deviceFamily are part of the signed payload; if the renderer
    // doesn't pass them, we fall back to '' (gateway normalizes both sides).
    ipcMain.handle('device:build-identity', async (_, opts: {
      clientId: string; clientMode: string; role: string;
      scopes: string[]; token: string; nonce: string; signedAt?: number;
      platform?: string; deviceFamily?: string;
    }) => {
      const start = Date.now()
      console.log(`[Device] device:build-identity called (clientId=${opts.clientId}, scopes=${opts.scopes.length})`)
      try {
        const nodeCrypto = require('crypto')
        const { id: deviceId, publicKey: publicKeyRaw, privateKeyPem } = this.deviceKey()
        const publicKey = publicKeyRaw.toString('base64')
          .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')

        // Payload format must match the gateway's verifier exactly. Source of truth:
        //   src/gateway/device-auth.ts (gateway-side payload reconstruction).
        // Versions:
        //   v1: legacy, removed upstream in 2026
        //   v2: "v2|deviceId|clientId|clientMode|role|scopes|signedAtMs|token|nonce"
        //   v3: v2 plus "|<normalized-platform>|<normalized-deviceFamily>" appended.
        // Post-2026.5 gateway tries v3 first; v2 still works but triggers a
        // metadata-upgrade re-pairing flow on first reconnect (NOT_PAIRED 1008).
        // We sign v3 directly to skip that re-approval round-trip.
        //
        // Normalization (src/gateway/device-metadata-normalization.ts):
        // trim, then lowercase ASCII A-Z only. We do the same here so both
        // sides produce a byte-identical payload string.
        const normalizeMeta = (s: string | undefined): string => {
          if (!s) return ''
          let out = ''
          for (const ch of s.trim()) {
            const c = ch.charCodeAt(0)
            out += c >= 65 && c <= 90 ? String.fromCharCode(c + 32) : ch
          }
          return out
        }

        const signedAt = opts.signedAt ?? Date.now()
        const payloadStr = [
          'v3',
          deviceId,
          opts.clientId,
          opts.clientMode,
          opts.role,
          opts.scopes.join(','),
          signedAt.toString(),
          opts.token || '',
          opts.nonce || '',
          normalizeMeta(opts.platform),
          normalizeMeta(opts.deviceFamily),
        ].join('|')

        const sigBuffer = nodeCrypto.sign(null, Buffer.from(payloadStr), privateKeyPem)
        const signature = sigBuffer.toString('base64')
          .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')

        const result = { id: deviceId, publicKey, signature, signedAt, nonce: opts.nonce }
        console.log(`[Device] device:build-identity resolved in ${Date.now() - start}ms (deviceId: ${deviceId.slice(0, 16)}...)`)
        return result
      } catch (error) {
        console.error(`[Device] device:build-identity failed in ${Date.now() - start}ms:`, error)
        return null
      }
    })

    ipcMain.handle('gateway:get-port', async () => {
      try {
        return (await this.configManager.loadConfig()).gateway?.port || DEFAULT_GATEWAY_PORT
      } catch (error) {
        console.error('[Gateway] Failed to read gateway port:', error)
        return DEFAULT_GATEWAY_PORT
      }
    })

    // Channel management handlers using OpenClaw CLI
    ipcMain.handle('channels:connected', async () => {
      return await this.chatAppConnector.connected()
    })

    ipcMain.handle('channels:connect', async (_, channelId: string, fields: Record<string, unknown>) => {
      return await this.chatAppConnector.connect(channelId, fields)
    })

    ipcMain.handle('channels:disconnect', async (_, channelId: string) => {
      if (channelId === WECHAT_ID) return await this.openClawManager.wechat.disconnect()
      return await this.chatAppConnector.disconnect(channelId)
    })

    // App config handlers for config store
    ipcMain.handle('config:get', async () => {
      try {
        return await this.configManager.getAppConfig()
      } catch (error) {
        console.error('Failed to get app config:', error)
        return null
      }
    })

    // Everything but the AI choice, such as the voice settings.
    ipcMain.handle('config:save', async (_, config) => {
      await this.configManager.saveAppConfig(config)
    })

    ipcMain.handle('config:choose-ai', async (_, config: AppProviderConfig, options?: { keyStored?: boolean }) => {
      await this.configManager.chooseAI(config, options)
      await this.openClawManager.applySavedConfig()
    })
    ipcMain.handle('config:undo-choose-ai', async () => {
      await this.configManager.undoChooseAI()
      await this.openClawManager.applySavedConfig()
    })

    // Speech-to-Text: receive audio from renderer, transcribe via configured provider.
    // Falls back to OpenAI (using BYOK key) or local Whisper when no STT config is saved.
    ipcMain.handle('stt:is-set-up', async () => {
      // While the user speaks, our local server has time to start.
      void this.autoStartWhisperServer()
      return (await this.speechService()) !== null
    })

    ipcMain.handle('stt:transcribe', async (_, audioBase64: string): Promise<SpeechResult> => {
      const service = await this.speechService()
      if (!service) return { problem: 'not-set-up' }
      const { language } = await this.settingsManager.getSettings()
      return this.sttManager.transcribe(Buffer.from(audioBase64, 'base64'), service, language)
    })

    // Whisper Server management
    ipcMain.handle('whisper-server:detect', async () => {
      try {
        return await this.whisperServerManager.detectInstallation()
      } catch (err: any) {
        console.error('[WhisperServer] detect IPC error:', err?.message || err)
        return { installed: false, canInstall: false, installerTool: null }
      }
    })

    ipcMain.handle('whisper-server:install', async () => {
      return await this.whisperServerManager.install()
    })

    ipcMain.handle('whisper-server:start', async (_, model?: string, port?: number) => {
      return await this.whisperServerManager.start(model, port)
    })

    ipcMain.handle('whisper-server:stop', async () => {
      await this.whisperServerManager.stop()
      return { success: true }
    })

    ipcMain.handle('whisper-server:status', async () => {
      return this.whisperServerManager.getStatus()
    })

    ipcMain.handle('config:get-openclaw', async () => {
      try {
        return { success: true, config: await this.configManager.loadConfig() }
      } catch (error) {
        console.error('[Config] Failed to read OpenClaw config:', error)
        return { success: false, error: error.message }
      }
    })

    ipcMain.handle('config:get-notices', () => this.configManager.getNotices())
    ipcMain.handle('config:dismiss-notice', (_, id: ConfigNotice['id']) => this.configManager.dismissNotice(id))
    this.configManager.onNoticesChanged((notices) => this.mainWindow?.webContents.send('config:notices', notices))

    // Model management - Real Ollama integration
    ipcMain.handle('model:install', async (_, modelId) => {
      console.log(`[ModelManager] Installing model: ${modelId}`)

      return await this.modelManager.installModel(modelId, (progress) => {
        // Send progress updates to renderer via the mainWindow
        if (this.mainWindow) {
          this.mainWindow.webContents.send('model:install-progress', progress)
        }
      })
    })

    ipcMain.handle('model:list-installed', async () => {
      console.log('[ModelManager] Listing installed models')
      return await this.modelManager.listInstalledModels()
    })

    ipcMain.handle('model:remove', async (_, modelId) => {
      console.log(`[ModelManager] Removing model: ${modelId}`)
      return await this.modelManager.removeModel(modelId)
    })

    ipcMain.handle('model:check-ollama', async () => {
      console.log('[ModelManager] Checking Ollama availability')
      return await this.modelManager.checkOllamaAvailable()
    })

    ipcMain.handle('model:install-ollama', async () => {
      console.log('[ModelManager] Installing Ollama')
      return await this.modelManager.installOllama()
    })

    ipcMain.handle('model:open-folder', async () => {
      console.log('[ModelManager] Opening model folder')
      const { shell } = require('electron')

      try {
        await shell.openPath(modelFolder())
        return { success: true }
      } catch (error) {
        console.error('[ModelManager] Error opening model folder:', error)
        return { success: false, message: error.message }
      }
    })

    // System information
    ipcMain.handle('system:get-info', () => ({
      ram: Math.round(os.totalmem() / 1024 ** 3),
      cpu: os.cpus()[0]?.model,
      arch: os.arch(),
      platform: os.platform(),
    }))

    // Settings management
    ipcMain.handle('settings:get', async () => {
      return await this.settingsManager.getSettings()
    })

    ipcMain.handle('settings:update', async (_, updates) => {
      return await this.settingsManager.updateSettings(updates)
    })

    ipcMain.handle('settings:set-start-on-boot', async (_, enabled) => {
      return await this.settingsManager.setStartOnBoot(enabled)
    })

    ipcMain.handle('settings:set-minimize-to-tray', async (_, enabled) => {
      return await this.settingsManager.setMinimizeToTray(enabled)
    })

    ipcMain.handle('settings:set-language', async (_, language: string) => {
      return await this.settingsManager.setLanguage(language)
    })

    // Platform-specific handlers (permissions, etc.)
    if (process.platform === 'darwin') {
      registerMacHandlers(() => this.mainWindow)
    } else if (process.platform === 'win32') {
      registerWindowsHandlers()
    }

    ipcMain.handle('wechat:login', async () => {
      await this.openClawManager.wechat.login()
    })

    ipcMain.handle('wechat:answer', async (_, number: string) => {
      this.openClawManager.wechat.answer(number)
    })

    ipcMain.handle('wechat:cancel', async () => {
      this.openClawManager.wechat.cancel()
    })

    // Agent Management
    ipcMain.handle('agents:list', async () => {
      return await this.openClawManager.listAgents()
    })

    ipcMain.handle('agents:update', async (_, agentId, config) => {
      console.log(`Updating agent: ${agentId}`)
      const result = await this.openClawManager.updateAgent(agentId, config)

      if (result.success) await this.openClawManager.applySavedConfig()
      return result
    })

    // System integration
    ipcMain.handle('window:notify-if-away', (_, title: string, body: string) => {
      if (this.mainWindow?.isFocused() || !Notification.isSupported()) return
      this.awayNotification = new Notification({ title, body })
      this.awayNotification.on('click', () => this.focusMainWindow())
      this.awayNotification.show()
    })

    ipcMain.handle('chat:save-file', (event, url: unknown, name: unknown) => saveChatFile(event.sender, url, name))

    ipcMain.handle('system:open-external', async (_, url) => {
      await safeOpenExternal(url)
    })

    // NOTE: 'system:show-in-folder' was removed (security/cleanliness). It
    // passed a renderer-supplied path straight to shell.showItemInFolder with
    // no validation and had no first-party caller. Re-add via a validated
    // chokepoint (see safe-open-path.ts) if a real need appears.

    // Skills: the Gateway installs, updates and switches them. Only opening
    // and removing a skill's folder happens here.
    ipcMain.handle('skills:open-folder', async (_, folder: string, agentId: string | null) => {
      return await this.workspaceManager.openSkill(folder, agentId)
    })

    ipcMain.handle('skills:remove', async (_, folder: string, agentId: string | null) => {
      return await this.workspaceManager.removeSkill(folder, agentId)
    })

    // Who can use each chat app's bot
    ipcMain.handle('access:get', async () => {
      return await this.accessControlManager.getChannelAccess()
    })

    ipcMain.handle('access:set', async (_, channelId: string, change: AccessChange) => {
      return await this.accessControlManager.setChannelAccess(channelId, change)
    })

    // Memory surface
    ipcMain.handle('memory:list-files', async (_, agentId?: string) => {
      return await this.workspaceManager.listMemory(agentId)
    })

    // Doctor management
    ipcMain.handle('doctor:run', () => this.openClawManager.checkHealth())
    ipcMain.handle('doctor:support-file', async () => {
      const name = `openclaw-support-${new Date().toISOString().slice(0, 19).replaceAll(':', '-')}.zip`
      shell.showItemInFolder(await this.openClawManager.createSupportFile(join(app.getPath('downloads'), name)))
    })
    ipcMain.handle('doctor:repair', () => this.openClawManager.repair(async (run) => {
      // Repairing again and again must not push out the copy from before the last update.
      const [newest] = this.dataBackups.list()
      if (newest && Date.now() - Date.parse(newest.createdAt) < 24 * 60 * 60 * 1000) return
      const version = /\d+\.\d+\.\d+/.exec(await run(['--version']))?.[0] ?? 'unknown'
      await this.saveDataCopy(version, run)
    }))

    ipcMain.handle('tools:set-switch', async (_, name: ToolSwitch, enabled: boolean) => {
      return await this.toolsManager.setSwitch(name, enabled)
    })

    ipcMain.handle('tools:allow-all', async () => {
      return await this.toolsManager.allowAllTools()
    })

    // Agent Binding Management
    ipcMain.handle('agent-bindings:list', async () => {
      return await this.openClawManager.agentBindings.listAgentBindings()
    })

    ipcMain.handle('agent-bindings:add', async (_, binding: AgentBinding) => {
      return await this.openClawManager.agentBindings.addAgentBinding(binding)
    })

    ipcMain.handle('agent-bindings:remove', async (_, binding: AgentBinding) => {
      return await this.openClawManager.agentBindings.removeAgentBinding(binding)
    })

    // Workspace file management. The optional agentId scopes file ops to a
    // specific agent's workspace dir (main → ~/.openclaw/workspace, others →
    // their configured/sibling dir); omitted → main agent for back-compat.
    ipcMain.handle('workspace:list', async (_, agentId?: string) => {
      return await this.workspaceManager.listFiles(agentId)
    })

    ipcMain.handle('workspace:read', async (_, name: string, agentId?: string) => {
      return await this.workspaceManager.readFile(name, agentId)
    })

    ipcMain.handle('workspace:write', async (_, name: string, content: string, expectedHash: string | null, agentId?: string) => {
      return await this.workspaceManager.writeFile(name, content, expectedHash, agentId)
    })

    ipcMain.handle('workspace:reset', async (_, name: string, agentId?: string) => {
      return await this.workspaceManager.resetFile(name, agentId)
    })

    ipcMain.handle('workspace:create', async (_, name: string, agentId?: string) => {
      return await this.workspaceManager.createFile(name, agentId)
    })

    ipcMain.handle('workspace:delete', async (_, name: string, agentId?: string) => {
      return await this.workspaceManager.deleteFile(name, agentId)
    })

    ipcMain.handle('workspace:open-dir', async (_, agentId?: string) => {
      return await this.workspaceManager.openDir(agentId)
    })

    ipcMain.handle('backups:list', () => this.dataBackups.list())
    ipcMain.handle('backups:restore', (_event, id: string) => this.restoreDataCopy(id))

    // App version and update checks
    ipcMain.handle('app:get-version', () => app.getVersion())

    ipcMain.handle('app:check-for-updates', async () => {
      const current = app.getVersion()
      // Packaged builds ask the update feed, which is what can actually
      // install. Unpackaged dev builds have no feed, so they ask the releases
      // API, purely so the banner stays testable.
      if (app.isPackaged) {
        try {
          const result = await this.appUpdater.check({ askedByUser: true })
          return {
            hasUpdate: result.hasUpdate,
            needsNewerSystem: result.needsNewerSystem,
            currentVersion: current,
            latestVersion: result.latestVersion ?? current,
            downloads: {},
          }
        } catch (error) {
          console.error('[Update] Update feed check failed:', error)
          return { hasUpdate: false, failed: true, currentVersion: current, latestVersion: current, downloads: {} }
        }
      }
      try {
        const data = await fetchLatestRelease()
        const hasUpdate = isNewerSemver(data.version, current)
        return {
          hasUpdate,
          currentVersion: current,
          latestVersion: data.version,
          releaseDate: data.releaseDate,
          downloads: data.downloads,
        }
      } catch (error) {
        console.error('[Update] Failed to check for updates:', error)
        return { hasUpdate: false, failed: true, currentVersion: current, latestVersion: current, downloads: {} }
      }
    })

    // Consented update actions. Nothing downloads or installs without these.
    ipcMain.handle('app:download-update', async () => {
      try {
        await this.appUpdater.download()
        return { ok: true }
      } catch (error: any) {
        console.error('[Update] Download failed:', error)
        return { ok: false, error: error?.message ?? String(error) }
      }
    })

    ipcMain.handle('app:install-update', () => this.appUpdater.install())

    ipcMain.handle('app:set-unsaved-text', (_event, unsaved: boolean) => {
      this.unsavedText = unsaved
    })

    ipcMain.handle('app:close-anyway', () => {
      this.unsavedText = false
      this.closeAnyway?.()
    })
  }

  private async initializeEnvironment() {
    console.log('[OpenclawApp] Initializing environment variables...')
    try {
      await this.environmentManager.initializeEnvironment()
      console.log('[OpenclawApp] Environment variables initialized successfully')
    } catch (error) {
      console.error('[OpenclawApp] Failed to initialize environment variables:', error)
    }
  }

  private async speechService() {
    const managedPort = this.whisperServerManager.isRunning() ? this.whisperServerManager.getActivePort() : null
    return chooseSpeechService((await this.configManager.getAppConfig()) ?? {}, managedPort)
  }

  private async autoStartWhisperServer() {
    try {
      const appConfig = await this.configManager.getAppConfig()
      const sttProvider = appConfig?.stt?.provider
      if (sttProvider !== 'local') return

      const detection = await this.whisperServerManager.detectInstallation()
      if (!detection.installed) return

      const model = appConfig?.stt?.localModel || undefined
      console.log('[OpenclawApp] Auto-starting whisper server for local STT...')
      await this.whisperServerManager.start(model)
    } catch (error) {
      console.error('[OpenclawApp] Failed to auto-start whisper server:', error)
    }
  }
}

// Add error handling for uncaught exceptions and unhandled promise rejections
process.on('uncaughtException', (error) => {
  console.error('[OpenclawApp] Uncaught Exception:', error)
  // Don't exit immediately, let the app continue if possible
})

process.on('unhandledRejection', (reason, promise) => {
  console.error('[OpenclawApp] Unhandled Rejection at:', promise, 'reason:', reason)
  // Don't exit immediately, let the app continue if possible
})

// Add error handling for stdout/stderr to prevent EPIPE errors
process.stdout.on('error', (err) => {
  if (err.code === 'EPIPE') {
    // Ignore EPIPE errors (broken pipe)
    return
  }
  console.error('[OpenclawApp] stdout error:', err)
})

process.stderr.on('error', (err) => {
  if (err.code === 'EPIPE') {
    // Ignore EPIPE errors (broken pipe)
    return
  }
  console.error('[OpenclawApp] stderr error:', err)
})

// Single-instance gate: exit before constructing managers, because
// ConfigManager's constructor already runs config repairs.
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  console.log('[OpenclawApp] Another OpenClaw Easy instance is already running — quitting')
  app.exit(0)
}

// Initialize the app
const openclawApp = new OpenclawEasyApp()

app.on('second-instance', () => {
  openclawApp.focusMainWindow()
})

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) { return }
  openclawApp.initialize()
}).catch((error) => {
  console.error('[OpenclawApp] Error during app initialization:', error)
})

// Quit when all windows are closed, except on macOS
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

/** Longer than the Gateway's own time to stop, so that this only cuts off a hung step. */
const QUIT_LIMIT_MS = 12_000

/** End what this app started. A Gateway that someone else runs is left alone. */
async function stopServices(): Promise<void> {
  openclawApp.isQuitting = true
  // Not under QUIT_LIMIT_MS: that would end an update of the data halfway.
  await openclawApp.openClawManager.cancelStart()
  try {
    await Promise.race([
      Promise.all([
        openclawApp.openClawManager.shutdown(),
        openclawApp.whisperServerManager.stop(),
      ]),
      new Promise((resolve) => setTimeout(resolve, QUIT_LIMIT_MS)),
    ])
  } catch (error) {
    console.error('[OpenclawApp] Error stopping services:', error)
  }
  openclawApp.openClawManager.destroy()
}

// Guard against double-entry: the first call does cleanup then force-exits;
// subsequent calls (or re-entrant before-quit from app.quit()) are ignored.
let isCleaningUp = false
app.on('before-quit', (event) => {
  if (isCleaningUp) return
  event.preventDefault()
  if (openclawApp.asksBeforeClosing(() => app.quit())) return
  isCleaningUp = true
  openclawApp.telemetryManager.stop()
  console.log('[OpenclawApp] App is shutting down, stopping services...')
  void stopServices().finally(() => setImmediate(() => app.exit(0)))
})

// Ctrl+C and system shutdown during development
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => void stopServices().finally(() => process.exit(0)))
}

// The deprecated `new-window` event was removed in Electron 31. The
// main window already declares `setWindowOpenHandler` which covers the
// same surface (intercepting target=_blank and `window.open` calls
// from the renderer) AND honours the URL validator. No replacement
// handler needed here.