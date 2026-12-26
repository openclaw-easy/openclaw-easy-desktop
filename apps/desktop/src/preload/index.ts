import { contextBridge, ipcRenderer } from 'electron'
import type { ConfigNotice } from '../shared/configNotices'
import type { SetupState } from '../shared/assistantStatus'
import type { AgentBinding } from '../shared/agentRouting'
import type { WeChatLoginEvent } from '../shared/chatApps'

// Custom APIs for renderer
const api = {
  // OpenClaw process management
  startOpenClaw: () => ipcRenderer.invoke('openclaw:start'),
  stopOpenClaw: () => ipcRenderer.invoke('openclaw:stop'),
  getStatus: () => ipcRenderer.invoke('openclaw:status'),
  getOpenClawLogs: () => ipcRenderer.invoke('openclaw:logs'),

  openDashboard: () => ipcRenderer.invoke('gateway:open-dashboard'),
  getGatewayToken: () => ipcRenderer.invoke('gateway:get-token'),
  buildDeviceIdentity: (opts: {
    clientId: string; clientMode: string; role: string;
    scopes: string[]; token: string; nonce: string; signedAt?: number;
    platform?: string; deviceFamily?: string;
  }) => ipcRenderer.invoke('device:build-identity', opts),
  getGatewayPort: () => ipcRenderer.invoke('gateway:get-port'),

  // Channel management using OpenClaw CLI

  // Event subscriptions - Real-time events
  onStatusUpdate: (callback: (status: any) => void) => {
    const handler = (_: any, status: any) => callback(status);
    ipcRenderer.on('openclaw:status-update', handler);
    // Return a cleanup function
    return () => ipcRenderer.removeListener('openclaw:status-update', handler);
  },
  /** Progress of unpacking the bundled OpenClaw after an install or update. */
  onSetupState: (callback: (state: SetupState) => void) => {
    const handler = (_: any, state: SetupState) => callback(state);
    ipcRenderer.on('bundle:status', handler);
    return () => ipcRenderer.removeListener('bundle:status', handler);
  },
  onLogUpdate: (callback: (log: any) => void) => {
    const handler = (_: any, log: any) => callback(log);
    ipcRenderer.on('openclaw:log-update', handler);
    // Return a cleanup function
    return () => ipcRenderer.removeListener('openclaw:log-update', handler);
  },
  getOpenClawConfig: () => ipcRenderer.invoke('config:get-openclaw'),

  // App config management (for config store)
  getConfig: () => ipcRenderer.invoke('config:get'),
  saveConfig: (config: any) => ipcRenderer.invoke('config:save', config),
  chooseAI: (config: any, options?: { keyStored?: boolean }) => ipcRenderer.invoke('config:choose-ai', config, options),
  undoChooseAI: () => ipcRenderer.invoke('config:undo-choose-ai'),

  // Model management - Enhanced with real Ollama integration
  installModel: (modelId: string) => ipcRenderer.invoke('model:install', modelId),
  getInstalledModels: () => ipcRenderer.invoke('model:list-installed'),
  removeModel: (modelId: string) => ipcRenderer.invoke('model:remove', modelId),
  checkOllamaAvailable: () => ipcRenderer.invoke('model:check-ollama'),
  installOllama: () => ipcRenderer.invoke('model:install-ollama'),
  openModelFolder: () => ipcRenderer.invoke('model:open-folder'),
  onModelInstallProgress: (callback: (progress: any) => void) => {
    const handler = (_: any, progress: any) => callback(progress);
    ipcRenderer.on('model:install-progress', handler);
    // Return a cleanup function
    return () => ipcRenderer.removeListener('model:install-progress', handler);
  },
  getConnectedChannels: () => ipcRenderer.invoke('channels:connected'),
  connectChannel: (channelId: string, fields: Record<string, string>) => ipcRenderer.invoke('channels:connect', channelId, fields),
  disconnectChannel: (channelId: string) => ipcRenderer.invoke('channels:disconnect', channelId),
  startWeChatLogin: (onEvent: (event: WeChatLoginEvent) => void) => {
    const handler = (_event: unknown, event: WeChatLoginEvent) => onEvent(event)
    ipcRenderer.on('wechat:login', handler)
    void ipcRenderer.invoke('wechat:login')
    return () => {
      ipcRenderer.removeListener('wechat:login', handler)
      void ipcRenderer.invoke('wechat:cancel')
    }
  },
  answerWeChat: (number: string) => ipcRenderer.invoke('wechat:answer', number),

  // Background gateway-restart progress (queued → restarting → ready/failed).
  // Emitted by openclaw-manager.ts requestRestartIfChanged() after a
  // provider switch or agent model change. Lets the dashboard show a
  // small "Applying changes…" pill instead of blocking the modal.
  onGatewayRestartStatus: (
    callback: (event: { status: 'queued' | 'restarting' | 'ready' | 'failed'; reason: string }) => void,
  ) => {
    const handler = (_e: any, payload: { status: 'queued' | 'restarting' | 'ready' | 'failed'; reason: string }) => callback(payload)
    ipcRenderer.on('gateway:restart-status', handler)
    return () => ipcRenderer.removeListener('gateway:restart-status', handler)
  },

  getConfigNotices: () => ipcRenderer.invoke('config:get-notices'),
  dismissConfigNotice: (id: ConfigNotice['id']) => ipcRenderer.invoke('config:dismiss-notice', id),
  onConfigNotices: (callback: (notices: ConfigNotice[]) => void) => {
    const handler = (_e: unknown, notices: ConfigNotice[]) => callback(notices)
    ipcRenderer.on('config:notices', handler)
    return () => ipcRenderer.removeListener('config:notices', handler)
  },
  // Agent management
  listAgents: () => ipcRenderer.invoke('agents:list'),
  updateAgent: (agentId: string, config: any) => ipcRenderer.invoke('agents:update', agentId, config),

  // System integration
  openExternal: (url: string) => ipcRenderer.invoke('system:open-external', url),
  notifyIfAway: (title: string, body: string) => ipcRenderer.invoke('window:notify-if-away', title, body),
  saveChatFile: (url: string, name: string) => ipcRenderer.invoke('chat:save-file', url, name),
  getSystemInfo: () => ipcRenderer.invoke('system:get-info'),

  // Skills management
  openSkillFolder: (folder: string, agentId: string | null) => ipcRenderer.invoke('skills:open-folder', folder, agentId),
  removeSkill: (folder: string, agentId: string | null) => ipcRenderer.invoke('skills:remove', folder, agentId),

  // Who can use each chat app's bot
  getChannelAccess: () => ipcRenderer.invoke('access:get'),
  setChannelAccess: (channelId: string, change: any) => ipcRenderer.invoke('access:set', channelId, change),

  // Memory surface
  listMemoryFiles: (agentId?: string) => ipcRenderer.invoke('memory:list-files', agentId),

  // Doctor management
  runDoctor: () => ipcRenderer.invoke('doctor:run'),
  repairOpenClaw: () => ipcRenderer.invoke('doctor:repair'),
  createSupportFile: () => ipcRenderer.invoke('doctor:support-file'),

  // Agent routing management
  listAgentBindings: () => ipcRenderer.invoke('agent-bindings:list'),
  addAgentBinding: (binding: AgentBinding) => ipcRenderer.invoke('agent-bindings:add', binding),
  removeAgentBinding: (binding: AgentBinding) => ipcRenderer.invoke('agent-bindings:remove', binding),

  setToolSwitch: (name: string, enabled: boolean) => ipcRenderer.invoke('tools:set-switch', name, enabled),
  allowAllTools: () => ipcRenderer.invoke('tools:allow-all'),

  // Settings management
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (updates: any) => ipcRenderer.invoke('settings:update', updates),
  setStartOnBoot: (enabled: boolean) => ipcRenderer.invoke('settings:set-start-on-boot', enabled),
  setMinimizeToTray: (enabled: boolean) => ipcRenderer.invoke('settings:set-minimize-to-tray', enabled),
  setLanguage: (language: string) => ipcRenderer.invoke('settings:set-language', language),

  // System permissions (macOS + Windows)
  getPlatform: () => process.platform,
  checkAllPermissions: () => ipcRenderer.invoke('permissions:check-all'),
  requestPermission: (type: 'microphone' | 'camera') => ipcRenderer.invoke('permissions:request', type),
  openPermissionSettings: (type: string) => ipcRenderer.invoke('permissions:open-system-settings', type),

  // Workspace file management. Optional agentId scopes ops to that agent's
  // workspace dir; omitted → the main agent's ~/.openclaw/workspace.
  listWorkspaceFiles: (agentId?: string) => ipcRenderer.invoke('workspace:list', agentId),
  readWorkspaceFile: (name: string, agentId?: string) => ipcRenderer.invoke('workspace:read', name, agentId),
  writeWorkspaceFile: (name: string, content: string, expectedHash: string | null, agentId?: string) => ipcRenderer.invoke('workspace:write', name, content, expectedHash, agentId),
  resetWorkspaceFile: (name: string, agentId?: string) => ipcRenderer.invoke('workspace:reset', name, agentId),
  createWorkspaceFile: (name: string, agentId?: string) => ipcRenderer.invoke('workspace:create', name, agentId),
  deleteWorkspaceFile: (name: string, agentId?: string) => ipcRenderer.invoke('workspace:delete', name, agentId),
  openWorkspaceDir: (agentId?: string) => ipcRenderer.invoke('workspace:open-dir', agentId),

  // Speech-to-Text
  isSpeechSetUp: () => ipcRenderer.invoke('stt:is-set-up'),
  transcribeAudio: (audioBase64: string) => ipcRenderer.invoke('stt:transcribe', audioBase64),

  // Whisper Server management
  detectWhisperServer: () => ipcRenderer.invoke('whisper-server:detect'),
  installWhisperServer: () => ipcRenderer.invoke('whisper-server:install'),
  startWhisperServer: (model?: string, port?: number) => ipcRenderer.invoke('whisper-server:start', model, port),
  stopWhisperServer: () => ipcRenderer.invoke('whisper-server:stop'),
  getWhisperServerStatus: () => ipcRenderer.invoke('whisper-server:status'),
  onWhisperServerStatus: (callback: (status: any) => void) => {
    const handler = (_: any, status: any) => callback(status)
    ipcRenderer.on('whisper-server:status-update', handler)
    return () => ipcRenderer.removeListener('whisper-server:status-update', handler)
  },
  // App update
  getAppVersion: () => ipcRenderer.invoke('app:get-version'),
  checkForUpdates: () => ipcRenderer.invoke('app:check-for-updates'),
  onUpdateAvailable: (cb: (data: any) => void) => {
    const handler = (_: any, data: any) => cb(data)
    ipcRenderer.on('app:update-available', handler)
    return () => ipcRenderer.removeListener('app:update-available', handler)
  },
  // Consented update actions — nothing downloads or installs unprompted.
  downloadUpdate: () => ipcRenderer.invoke('app:download-update'),
  installUpdate: () => ipcRenderer.invoke('app:install-update'),
  setUnsavedText: (unsaved: boolean) => ipcRenderer.invoke('app:set-unsaved-text', unsaved),
  onAskBeforeClosing: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('app:ask-before-closing', handler)
    return () => ipcRenderer.removeListener('app:ask-before-closing', handler)
  },
  closeAnyway: () => ipcRenderer.invoke('app:close-anyway'),
  listDataBackups: () => ipcRenderer.invoke('backups:list'),
  restoreDataBackup: (id: string) => ipcRenderer.invoke('backups:restore', id),
  onUpdateDownloadProgress: (cb: (data: any) => void) => {
    const handler = (_: any, data: any) => cb(data)
    ipcRenderer.on('app:update-download-progress', handler)
    return () => ipcRenderer.removeListener('app:update-download-progress', handler)
  },
  onUpdateDownloaded: (cb: (data: any) => void) => {
    const handler = (_: any, data: any) => cb(data)
    ipcRenderer.on('app:update-downloaded', handler)
    return () => ipcRenderer.removeListener('app:update-downloaded', handler)
  },
  onUpdateError: (cb: (data: any) => void) => {
    const handler = (_: any, data: any) => cb(data)
    ipcRenderer.on('app:update-error', handler)
    return () => ipcRenderer.removeListener('app:update-error', handler)
  },
}

// Use `contextBridge` APIs to expose Electron APIs to renderer
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electronAPI', api)
  } catch (error) {
    console.error('Error exposing API:', error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electronAPI = api
}