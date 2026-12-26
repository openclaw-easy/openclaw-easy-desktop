import { app } from 'electron'
import * as fs from 'fs/promises'
import * as path from 'path'
import * as os from 'os'
import { LANGUAGE_CODES } from '../../shared/languages'
import { replaceFile } from './private-files'

export interface AppSettings {
  startOnBoot: boolean
  minimizeToTray: boolean
  autoUpdate: boolean
  language: string
  version?: string
  lastUpdated?: string
  /** Last app version whose "What's new" dialog the user has seen. */
  lastSeenWhatsNewVersion?: string
  /** The assistant was on when the app closed, so the next start of the app turns it on again. */
  resumeAssistant?: boolean
}

const DEFAULT_SETTINGS: AppSettings = {
  startOnBoot: false,
  minimizeToTray: true,
  autoUpdate: true,
  language: 'en',
  version: '1.0.0'
}

function firstLanguage(preferred: string[]): string {
  const codes = preferred.map((language) => language.split('-')[0])
  return codes.find((code) => (LANGUAGE_CODES as readonly string[]).includes(code)) ?? DEFAULT_SETTINGS.language
}

export class SettingsManager {
  private settingsPath: string
  private settings: AppSettings | null = null
  private cachedMinimizeToTray: boolean | null = null

  constructor(
    homeDir = os.homedir(),
    private readonly systemLanguages = () => app.getPreferredSystemLanguages(),
  ) {
    const openclawDir = path.join(homeDir, '.openclaw')
    this.settingsPath = path.join(openclawDir, 'desktop-settings.json')
  }

  async getSettings(): Promise<AppSettings> {
    if (this.settings) return this.settings

    let content: string | null = null
    try {
      content = await fs.readFile(this.settingsPath, 'utf-8')
      this.settings = { ...DEFAULT_SETTINGS, ...JSON.parse(content) } as AppSettings
    } catch (error: any) {
      if (content === null && error.code === 'ENOENT') {
        this.settings = { ...DEFAULT_SETTINGS, language: firstLanguage(this.systemLanguages()) }
        await this.saveSettings()
      } else {
        console.error('[SettingsManager] Could not read the settings:', error)
        this.settings = { ...DEFAULT_SETTINGS }
      }
    }
    this.cachedMinimizeToTray = this.settings!.minimizeToTray
    return this.settings!
  }

  async saveSettings(): Promise<void> {
    if (!this.settings) return
    this.settings.lastUpdated = new Date().toISOString()
    await replaceFile(this.settingsPath, JSON.stringify(this.settings, null, 2))
  }

  async updateSettings(updates: Partial<AppSettings>): Promise<void> {
    const current = await this.getSettings()
    this.settings = { ...current, ...updates }
    await this.saveSettings()
  }

  async setStartOnBoot(enabled: boolean): Promise<{ success: boolean; error?: string }> {
    try {
      // Update Electron's login item settings
      app.setLoginItemSettings({
        openAtLogin: enabled,
        ...(process.platform === 'darwin' ? { type: 'mainAppService' } : {}),
        ...(process.platform === 'win32' ? { path: process.execPath, args: [] } : {})
      })

      // Save to settings file
      await this.updateSettings({ startOnBoot: enabled })

      console.log(`[SettingsManager] Start on boot ${enabled ? 'enabled' : 'disabled'}`)
      return { success: true }
    } catch (error: any) {
      console.error('[SettingsManager] Failed to set start on boot:', error)
      return { success: false, error: error.message }
    }
  }

  /** The assistant starts with the app for people who asked for that, or who had it on when the app closed. */
  async shouldStartAssistantAtLaunch(): Promise<boolean> {
    const { startOnBoot, resumeAssistant } = await this.getSettings()
    if (resumeAssistant) await this.updateSettings({ resumeAssistant: undefined })
    return startOnBoot || Boolean(resumeAssistant)
  }

  async setMinimizeToTray(enabled: boolean): Promise<void> {
    await this.updateSettings({ minimizeToTray: enabled })
    this.cachedMinimizeToTray = enabled
    console.log(`[SettingsManager] Minimize to tray ${enabled ? 'enabled' : 'disabled'}`)
  }

  /**
   * Synchronous getter for use in Electron event handlers where
   * event.preventDefault() must be called synchronously.
   * Returns the cached value, or the default (true) if not yet loaded.
   */
  getMinimizeToTraySync(): boolean {
    if (this.cachedMinimizeToTray !== null) {
      return this.cachedMinimizeToTray
    }
    // Settings not loaded yet — default is true (minimize to tray)
    return DEFAULT_SETTINGS.minimizeToTray
  }

  async setLanguage(language: string): Promise<void> {
    await this.updateSettings({ language })
    console.log(`[SettingsManager] Language set to ${language}`)
  }

  async applyStartupSettings(): Promise<void> {
    try {
      const settings = await this.getSettings()

      // Apply start on boot setting
      if (settings.startOnBoot !== undefined) {
        app.setLoginItemSettings({
          openAtLogin: settings.startOnBoot,
          ...(process.platform === 'darwin' ? { type: 'mainAppService' } : {}),
          ...(process.platform === 'win32' ? { path: process.execPath, args: [] } : {})
        })
      }

      console.log('[SettingsManager] Startup settings applied')
    } catch (error) {
      console.error('[SettingsManager] Failed to apply startup settings:', error)
    }
  }
}
