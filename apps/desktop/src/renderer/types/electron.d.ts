import type { AppProviderConfig } from '../../shared/appConfig';
import { AppStatus } from '../hooks/useAppBridge';
import type { AssistantStatusEvent, SetupState } from '../../shared/assistantStatus';
import type { ConfigNotice } from '../../shared/configNotices';
import type { DataBackup, RestoreProblem } from '../../shared/dataBackup';
import type { DoctorReport, RepairResult } from '../../shared/doctor';
import type { InstalledModel, ModelActionResult, ModelDownloadProgress } from '../../shared/localModels';
import type { AgentBinding, AgentBindingResult } from '../../shared/agentRouting';

// Update info returned by checkForUpdates / sent with app:update-available
export interface UpdateInfo {
  hasUpdate: boolean
  /** The check itself did not work, so nothing is known about updates. */
  failed?: boolean
  /** There is a newer version, but this computer's system is too old for it. */
  needsNewerSystem?: boolean
  currentVersion: string
  latestVersion: string
  releaseDate: string
  /** Which of them are there depends on the release. */
  downloads: Partial<Record<'mac-arm64' | 'mac-x64' | 'win-x64' | 'linux-x64', string>>
}

// Session management types
export interface SessionConfig {
  dmScope?: "main" | "per-peer" | "per-channel-peer" | "per-account-channel-peer";
  identityLinks?: Record<string, string[]>;
}

export interface ElectronAPI {
  // Config
  getConfig: () => Promise<AppProviderConfig | null>;
  /** For everything but the AI choice. */
  saveConfig: (config: AppProviderConfig) => Promise<void>;
  /** Saves the AI choice and makes the assistant use it. `keyStored`: the assistant already has the own key. */
  chooseAI: (config: AppProviderConfig, options?: { keyStored?: boolean }) => Promise<void>;
  /** Takes the last chooseAI back. */
  undoChooseAI: () => Promise<void>;

  // OpenClaw Management
  startOpenClaw: () => Promise<void>;
  stopOpenClaw: () => Promise<void>;
  getStatus: () => Promise<AppStatus>;
  getOpenClawConfig: () => Promise<{ success: boolean; config?: any; error?: string }>;
  getGatewayToken: () => Promise<string | null>;
  getGatewayPort: () => Promise<number>;

  // Event Listeners
  onStatusUpdate: (callback: (event: AssistantStatusEvent) => void) => () => void;
  onSetupState: (callback: (state: SetupState) => void) => () => void;
  onLogUpdate: (callback: (log: string) => void) => () => void;

  /** Ids of the chat apps the assistant starts with the saved settings. */
  getConnectedChannels: () => Promise<string[]>;
  connectChannel: (channelId: string, fields: Record<string, string>) => Promise<import('../../shared/chatApps').ConnectResult>;
  disconnectChannel: (channelId: string) => Promise<{ success: boolean; error?: string }>;
  /** Shows WeChat's QR codes and questions as events. The returned function stops the login. */
  startWeChatLogin: (onEvent: (event: import('../../shared/chatApps').WeChatLoginEvent) => void) => () => void;
  /** The number that WeChat shows on the phone. */
  answerWeChat: (number: string) => Promise<void>;

  // JSON.parse of `openclaw channels list --json` — shape not guaranteed
  // (callers see both array and {chat:{…}} object forms), so keep it `any`.

  // Logs
  getOpenClawLogs: () => Promise<string[]>;

  // Settings
  getSettings: () => Promise<{
    startOnBoot: boolean;
    minimizeToTray: boolean;
    autoUpdate: boolean;
    language: string;
    version?: string;
    lastUpdated?: string;
  }>;
  setStartOnBoot: (enabled: boolean) => Promise<{ success: boolean; error?: string }>;
  setMinimizeToTray: (enabled: boolean) => Promise<void>;
  updateSettings: (updates: Record<string, unknown>) => Promise<void>;

  // Who can use each chat app's bot
  getChannelAccess: () => Promise<{
    success: boolean;
    channels?: import('../../shared/channelAccess').ChannelAccess[];
    error?: string;
  }>;
  setChannelAccess: (
    channelId: string,
    change: import('../../shared/channelAccess').AccessChange,
  ) => Promise<{ success: boolean; error?: string }>;

  // Memory surface
  listMemoryFiles: (agentId?: string) => Promise<{ success: boolean; files?: Array<{ name: string; size: number; modified: number }>; error?: string }>;

  // Doctor / commands discovery
  runDoctor: () => Promise<DoctorReport>;
  repairOpenClaw: () => Promise<RepairResult>;
  /** Shows the finished file in its folder. */
  createSupportFile: () => Promise<void>;
  onGatewayRestartStatus: (
    callback: (event: { status: 'queued' | 'restarting' | 'ready' | 'failed'; reason: string }) => void,
  ) => () => void;
  getConfigNotices: () => Promise<ConfigNotice[]>;
  dismissConfigNotice: (id: ConfigNotice['id']) => Promise<void>;
  onConfigNotices: (callback: (notices: ConfigNotice[]) => void) => () => void;
  // System Integration
  openExternal: (url: string) => Promise<void>;
  /** System notification, unless the user is already looking at the app. */
  notifyIfAway: (title: string, body: string) => Promise<void>;
  /** Asks where to save a file from the chat. False when it could not be fetched. */
  saveChatFile: (url: string, name: string) => Promise<boolean>;

  // Agent Management
  listAgents: () => Promise<any[]>;
  updateAgent: (agentId: string, config: any) => Promise<{ success: boolean; error?: string }>;

  // Model Management
  installModel: (modelId: string) => Promise<ModelActionResult>;
  getInstalledModels: () => Promise<InstalledModel[]>;
  removeModel: (modelId: string) => Promise<ModelActionResult>;
  checkOllamaAvailable: () => Promise<boolean>;
  installOllama: () => Promise<void>;
  openModelFolder: () => Promise<{ success: boolean; message?: string }>;
  onModelInstallProgress: (callback: (progress: ModelDownloadProgress) => void) => () => void;

  // System Info
  /** `ram` in GB. */
  getSystemInfo: () => Promise<{ ram: number; cpu?: string; arch: string; platform: string }>;

  // Skills Management
  // `agentId` null means the folder all assistants share.
  openSkillFolder: (folder: string, agentId: string | null) => Promise<{ success: boolean; error?: string }>;
  removeSkill: (folder: string, agentId: string | null) => Promise<{ success: boolean; error?: string }>;


  // Agent Routing Management
  listAgentBindings: () => Promise<{ success: boolean; bindings: AgentBinding[]; error?: string }>;
  addAgentBinding: (binding: AgentBinding) => Promise<AgentBindingResult>;
  /** Removes exactly this rule, as `listAgentBindings` returned it. */
  removeAgentBinding: (binding: AgentBinding) => Promise<AgentBindingResult>;

  setToolSwitch: (name: import('../../shared/toolSettings').ToolSwitch, enabled: boolean) => Promise<{ success: boolean; error?: string }>;
  allowAllTools: () => Promise<{ success: boolean; error?: string }>;

  // Language
  setLanguage: (language: string) => Promise<void>;

  // System permissions (macOS + Windows)
  getPlatform: () => string;
  checkAllPermissions: () => Promise<{
    microphone: string;
    camera: string;
    screen: string;
    accessibility: string;
  } | null>;
  requestPermission: (type: 'microphone' | 'camera') => Promise<boolean>;
  openPermissionSettings: (type: string) => Promise<boolean>;

  // Workspace file management. Optional agentId scopes to that agent's dir.
  listWorkspaceFiles: (agentId?: string) => Promise<{ success: boolean; files?: Array<{ name: string; size: number; modified: number }>; error?: string }>
  readWorkspaceFile: (name: string, agentId?: string) => Promise<{ success: boolean; content?: string; hash?: string; error?: string }>
  writeWorkspaceFile: (name: string, content: string, expectedHash: string | null, agentId?: string) => Promise<{ success: boolean; hash?: string; error?: string; conflict?: boolean }>
  resetWorkspaceFile: (name: string, agentId?: string) => Promise<{ success: boolean; error?: string }>
  createWorkspaceFile: (name: string, agentId?: string) => Promise<{ success: boolean; error?: string }>
  deleteWorkspaceFile: (name: string, agentId?: string) => Promise<{ success: boolean; error?: string }>
  openWorkspaceDir: (agentId?: string) => Promise<{ success: boolean; error?: string }>

  // Device identity for WebSocket auth (V3 payload — platform + deviceFamily
  // are part of the signed payload post-2026.5; gateway rejects V2 with
  // metadata-upgrade re-pairing on first reconnect).
  buildDeviceIdentity: (opts: {
    clientId: string; clientMode: string; role: string;
    scopes: string[]; token: string; nonce: string; signedAt?: number;
    platform?: string; deviceFamily?: string;
  }) => Promise<any>

  /** Opens OpenClaw's own dashboard in the browser, signed in. False if that did not work. */
  openDashboard: () => Promise<boolean>

  // Speech-to-Text
  isSpeechSetUp: () => Promise<boolean>
  transcribeAudio: (audioBase64: string) => Promise<import('../../shared/speech').SpeechResult>

  // Whisper Server management
  detectWhisperServer: () => Promise<{
    installed: boolean
    canInstall: boolean
    installerTool: 'pipx' | 'pip3' | null
    binaryPath?: string
  }>
  installWhisperServer: () => Promise<{ success: boolean; error?: string }>
  startWhisperServer: (model?: string, port?: number) => Promise<{ success: boolean; error?: string }>
  stopWhisperServer: () => Promise<{ success: boolean }>
  getWhisperServerStatus: () => Promise<{
    status: 'stopped' | 'installing' | 'starting' | 'running' | 'error'
    port: number
    model: string
    installed: boolean
    error?: string
  }>
  onWhisperServerStatus: (callback: (status: {
    status: 'stopped' | 'installing' | 'starting' | 'running' | 'error'
    port: number
    model: string
    installed: boolean
    error?: string
  }) => void) => () => void
  // App update
  getAppVersion: () => Promise<string>
  checkForUpdates: () => Promise<UpdateInfo>
  onUpdateAvailable: (cb: (data: UpdateInfo) => void) => () => void
  downloadUpdate: () => Promise<{ ok: boolean; error?: string }>
  installUpdate: () => Promise<void>
  /** Closing the window or the app then asks first. */
  setUnsavedText: (unsaved: boolean) => Promise<void>
  onAskBeforeClosing: (cb: () => void) => () => void
  /** Goes on with what `onAskBeforeClosing` was about. */
  closeAnyway: () => Promise<void>
  /** Copies saved before an update, newest first. */
  listDataBackups: () => Promise<DataBackup[]>
  /** Restarts the app when it works. */
  restoreDataBackup: (id: string) => Promise<{ problem?: RestoreProblem }>
  onUpdateDownloadProgress: (
    cb: (data: { percent: number; transferred: number; total: number; bytesPerSecond: number }) => void,
  ) => () => void
  onUpdateDownloaded: (cb: (data: { version?: string }) => void) => () => void
  onUpdateError: (cb: (data: { message: string }) => void) => () => void
}

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}