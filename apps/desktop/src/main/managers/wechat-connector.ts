import { promises as fs } from 'fs'
import * as path from 'path'
import type { ConfigManager } from './config-manager'
import { disconnectChatApp } from './channel-config'
import { qrImage, readTerminalQr, stripAnsi } from './terminal-qr'
import { WECHAT_ID, type WeChatLoginEvent } from '../../shared/chatApps'

const PACKAGE = '@tencent-weixin/openclaw-weixin'
/** The assistant cannot load older releases. Raise this when an upstream sync needs a newer one. */
const PLUGIN_VERSION = '2.4.10'
const INSTALL_TIMEOUT_MS = 5 * 60_000
const FIRST_CODE_TIMEOUT_MS = 90_000

/** The login offers to install its own, older choice of plugin when it cannot load ours. */
const INSTALL_PROMPT = /Install .*plugin\?/

/** What the plugin prints when it needs the number shown on the phone. */
const NUMBER_PROMPT = /输入手机微信显示的数字|你输入的数字不匹配/g

export interface LoginTerminal {
  onData(listener: (chunk: string) => void): unknown
  onExit(listener: (event: { exitCode: number }) => void): unknown
  write(data: string): void
  kill(): void
}

export interface WeChatDeps {
  configManager: Pick<ConfigManager, 'loadConfig' | 'mutateConfig'>
  /** Runs an openclaw command and returns what it printed. */
  run: (args: string[], timeoutMs?: number) => Promise<string>
  /** Runs an openclaw command in a terminal, which the login needs for its questions. */
  openTerminal: (args: string[]) => Promise<LoginTerminal>
  /** Folder where the plugin keeps signed-in accounts. */
  stateDir: string
  notify: (event: WeChatLoginEvent) => void
  log: (message: string) => void
}

function isOlder(version: string, than: string): boolean {
  return version.localeCompare(than, 'en', { numeric: true }) < 0
}

/** Allow the plugin and the channel to start; false when they already may. */
function enableWeChat(config: any): boolean {
  const plugin = config.plugins?.entries?.[WECHAT_ID]
  const channel = config.channels?.[WECHAT_ID]
  if (plugin?.enabled === true && channel?.enabled !== false) return false
  config.plugins ??= {}
  config.plugins.entries = { ...config.plugins.entries, [WECHAT_ID]: { ...plugin, enabled: true } }
  if (channel) channel.enabled = true
  return true
}

/**
 * Connects a personal WeChat account through Tencent's plugin, which is
 * installed on demand. The plugin only signs in from a terminal.
 */
export class WeChatConnector {
  private terminal: LoginTerminal | null = null
  private attempt = 0
  private install: Promise<unknown> | undefined

  constructor(private deps: WeChatDeps) {}

  /** Start a login; its progress is sent through `notify`. Replaces a login that is still open. */
  async login(): Promise<void> {
    this.cancel()
    const attempt = this.attempt
    const current = () => attempt === this.attempt
    const finish = (event: WeChatLoginEvent) => {
      if (!current()) return
      this.cancel()
      this.deps.notify(event)
    }
    try {
      await this.preparePlugin(() => current() && this.deps.notify({ state: 'installing' }))
      if (!current()) return
      await this.deps.configManager.mutateConfig(enableWeChat)
      const terminal = await this.deps.openTerminal(['channels', 'login', '--channel', WECHAT_ID])
      if (!current()) return terminal.kill()
      this.terminal = terminal

      const timeout = setTimeout(() => finish({ state: 'failed' }), FIRST_CODE_TIMEOUT_MS)
      let output = ''
      let shown: string | undefined
      let prompts = 0
      terminal.onData((chunk) => {
        if (!current()) return
        output += chunk
        const code = readTerminalQr(output)
        const image = code && qrImage(code)
        if (image && image !== shown) {
          clearTimeout(timeout)
          shown = image
          this.deps.notify({ state: 'scan', image })
        }
        const text = stripAnsi(output)
        if (INSTALL_PROMPT.test(text)) {
          clearTimeout(timeout)
          finish({ state: 'failed' })
          return
        }
        const asked = text.match(NUMBER_PROMPT) ?? []
        if (asked.length > prompts) {
          prompts = asked.length
          this.deps.notify({ state: 'code', wrong: asked[prompts - 1].includes('不匹配') })
        }
      })
      terminal.onExit(async ({ exitCode }) => {
        clearTimeout(timeout)
        const linked = exitCode === 0 && (await this.accounts()).length > 0
        finish(linked ? { state: 'connected' } : { state: 'failed' })
      })
    } catch (error: any) {
      finish({ state: 'failed', reason: error?.message })
    }
  }

  /** Pass on the number that WeChat shows on the phone. */
  answer(number: string): void {
    if (/^\d{1,12}$/.test(number)) this.terminal?.write(`${number}\r`)
  }

  cancel(): void {
    this.attempt++
    try {
      this.terminal?.kill()
    } catch {
      // It has already ended.
    }
    this.terminal = null
  }

  /** Sign out and keep the channel off. The plugin has no logout, so its saved accounts are deleted here. */
  async disconnect(): Promise<{ success: boolean; error?: string }> {
    this.cancel()
    try {
      await this.deps.configManager.mutateConfig((config: any) => {
        config.channels = { ...config.channels, [WECHAT_ID]: config.channels?.[WECHAT_ID] ?? {} }
        return disconnectChatApp(config, WECHAT_ID)
      })
      await fs.rm(path.join(this.deps.stateDir, 'accounts.json'), { force: true })
      await fs.rm(path.join(this.deps.stateDir, 'accounts'), { recursive: true, force: true })
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error?.message }
    }
  }

  /** Replace an installed plugin that this version of the assistant cannot load. */
  async updatePlugin(): Promise<void> {
    try {
      const config: any = await this.deps.configManager.loadConfig()
      if (config?.plugins?.entries?.[WECHAT_ID]?.enabled !== true) return
      await this.preparePlugin(() => this.deps.log('📦 Updating the WeChat plugin…'))
    } catch (error: any) {
      this.deps.log(`⚠️ The WeChat plugin could not be updated: ${error?.message}`)
    }
  }

  private async preparePlugin(onInstall: () => void): Promise<void> {
    const listed = await this.deps.run(['plugins', 'list', '--json'])
    const { plugins } = JSON.parse(listed.slice(listed.indexOf('{')))
    const version = plugins.find((plugin: any) => plugin.id === WECHAT_ID)?.version
    if (version && !isOlder(version, PLUGIN_VERSION)) return
    onInstall()
    // Without `npm:` the name is looked up on ClawHub. `--force` replaces an older version.
    this.install ??= this.deps
      .run(['plugins', 'install', `npm:${PACKAGE}@${PLUGIN_VERSION}`, '--force'], INSTALL_TIMEOUT_MS)
      .finally(() => {
        this.install = undefined
      })
    await this.install
  }

  /** Accounts the plugin has signed in, from its own list. */
  private async accounts(): Promise<string[]> {
    try {
      const ids: unknown = JSON.parse(await fs.readFile(path.join(this.deps.stateDir, 'accounts.json'), 'utf-8'))
      return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string' && id !== '') : []
    } catch {
      return []
    }
  }
}
