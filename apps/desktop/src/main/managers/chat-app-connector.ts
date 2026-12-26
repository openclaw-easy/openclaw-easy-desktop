import type { ConfigManager } from './config-manager'
import { connectChatApp, connectedChatApps, disconnectChatApp } from './channel-config'
import { findChatApp, readFields, type ConnectResult } from '../../shared/chatApps'

type ConfigStore = Pick<ConfigManager, 'loadConfig' | 'mutateConfig'>
type Fetch = (url: string, init?: RequestInit) => Promise<Pick<Response, 'json' | 'status'>>

/** Sends one request and returns the service's answer. Throws when it does not say anything about the bot. */
type Ask = (url: string, init?: RequestInit) => Promise<{ status: number; body: any }>

/** Which of the entered values the chat app does not accept, and its own words for it. */
interface Refusal {
  fields: string[]
  detail: string
}

type TokenCheck = (values: Record<string, string>, ask: Ask) => Promise<Refusal | null>

const CHECK_TIMEOUT_MS = 10_000

/** Slack also answers with status 200 when it has a problem of its own. */
const SLACK_OUTAGES = ['fatal_error', 'internal_error', 'ratelimited', 'request_timeout', 'service_unavailable']

async function askSlack(method: string, field: string, token: string, ask: Ask): Promise<Refusal | null> {
  const headers = { Authorization: `Bearer ${token}` }
  const { body } = await ask(`https://slack.com/api/${method}`, { method: 'POST', headers })
  if (SLACK_OUTAGES.includes(body.error)) throw new Error(body.error)
  return body.ok ? null : { fields: [field], detail: body.error ?? '' }
}

const TOKEN_CHECKS: Record<string, TokenCheck> = {
  telegram: async ({ botToken }, ask) => {
    const { body } = await ask(`https://api.telegram.org/bot${botToken}/getMe`)
    return body.ok ? null : { fields: ['botToken'], detail: body.description ?? '' }
  },
  discord: async ({ token }, ask) => {
    const { body } = await ask('https://discord.com/api/v10/users/@me', { headers: { Authorization: `Bot ${token}` } })
    return body.id ? null : { fields: ['token'], detail: body.message ?? '' }
  },
  slack: async ({ appToken, botToken }, ask) =>
    (await askSlack('auth.test', 'botToken', botToken, ask)) ?? askSlack('apps.connections.open', 'appToken', appToken, ask),
  feishu: async ({ domain, appId, appSecret }, ask) => {
    const host = domain === 'lark' ? 'open.larksuite.com' : 'open.feishu.cn'
    const { body } = await ask(`https://${host}/open-apis/auth/v3/tenant_access_token/internal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
    })
    return body.code === 0 ? null : { fields: ['appId', 'appSecret'], detail: body.msg ?? '' }
  },
  line: async ({ channelAccessToken }, ask) => {
    const headers = { Authorization: `Bearer ${channelAccessToken}` }
    const { status, body } = await ask('https://api.line.me/v2/bot/info', { headers })
    return status === 200 ? null : { fields: ['channelAccessToken'], detail: body.message ?? '' }
  },
}

/**
 * Connects and disconnects bots that sign in with tokens. The Gateway watches
 * the config file and starts or stops the bot by itself.
 */
export class ChatAppConnector {
  constructor(
    private configManager: ConfigStore,
    private fetch: Fetch = (url, init) => globalThis.fetch(url, init),
  ) {}

  async connected(): Promise<string[]> {
    return connectedChatApps(await this.configManager.loadConfig())
  }

  async connect(channelId: string, input: Record<string, unknown>): Promise<ConnectResult> {
    const app = findChatApp(channelId)
    if (!app || app.fields.length === 0) return { success: false, reason: 'failed', detail: channelId }
    const { values, invalid } = readFields(app, input ?? {})
    if (invalid.length > 0) return { success: false, reason: 'invalid' }

    let unchecked = false
    try {
      const refusal = await TOKEN_CHECKS[channelId]?.(values, (url, init) => this.ask(url, init))
      if (refusal) return { success: false, reason: 'rejected', ...refusal }
    } catch {
      unchecked = true
    }

    try {
      let approvalRequired = false
      await this.configManager.mutateConfig((config: any) => {
        approvalRequired = connectChatApp(config, channelId, values).approvalRequired
      })
      return { success: true, approvalRequired, ...(unchecked && { unchecked }) }
    } catch (error: any) {
      console.error(`[ChatAppConnector] Could not save ${channelId}:`, error)
      return { success: false, reason: 'failed', detail: error?.message }
    }
  }

  private async ask(url: string, init?: RequestInit): Promise<{ status: number; body: any }> {
    const response = await this.fetch(url, { ...init, signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) })
    if (response.status === 429 || response.status >= 500) throw new Error(`status ${response.status}`)
    return { status: response.status, body: await response.json() }
  }

  async disconnect(channelId: string): Promise<{ success: boolean; error?: string }> {
    try {
      await this.configManager.mutateConfig((config: any) => disconnectChatApp(config, channelId))
      return { success: true }
    } catch (error: any) {
      console.error(`[ChatAppConnector] Could not disconnect ${channelId}:`, error)
      return { success: false, error: error?.message }
    }
  }
}
