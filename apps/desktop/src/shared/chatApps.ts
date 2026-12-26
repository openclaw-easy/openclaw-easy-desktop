/** Chat apps the desktop app can connect, and what the owner pastes in for each. */

export interface ChatAppField {
  key: string
  /** What a correctly copied value looks like. */
  pattern?: RegExp
  example?: string
  secret?: boolean
  optional?: boolean
  /** Fixed choices; the first one is preselected. */
  options?: readonly string[]
}

export interface ChatApp {
  /** Key under `channels` in the assistant's config. */
  id: string
  color: string
  /** Page where the owner creates the bot. */
  site?: string
  /** Empty for chat apps that sign in with a QR code. */
  fields: readonly ChatAppField[]
}

export const WECHAT_ID = 'openclaw-weixin'

export const CHAT_APPS: readonly ChatApp[] = [
  { id: 'whatsapp', color: '#25D366', fields: [] },
  { id: WECHAT_ID, color: '#07C160', fields: [] },
  {
    id: 'telegram',
    color: '#229ED9',
    site: 'https://t.me/BotFather',
    fields: [{ key: 'botToken', secret: true, pattern: /^\d+:[\w-]{30,}$/, example: '1234567890:AAE…' }],
  },
  {
    id: 'discord',
    color: '#5865F2',
    site: 'https://discord.com/developers/applications',
    fields: [
      { key: 'token', secret: true, pattern: /^\S{50,}$/ },
      { key: 'serverId', pattern: /^\d{17,20}$/, example: '123456789012345678' },
    ],
  },
  {
    id: 'slack',
    color: '#ECB22E',
    site: 'https://api.slack.com/apps',
    fields: [
      { key: 'appToken', secret: true, pattern: /^xapp-\S+$/, example: 'xapp-…' },
      { key: 'botToken', secret: true, pattern: /^xoxb-\S+$/, example: 'xoxb-…' },
    ],
  },
  {
    id: 'feishu',
    color: '#00B1B0',
    fields: [
      { key: 'domain', options: ['feishu', 'lark'] },
      { key: 'appId', pattern: /^\S+$/, example: 'cli_…' },
      { key: 'appSecret', secret: true, pattern: /^\S+$/ },
      { key: 'name', optional: true },
    ],
  },
  {
    id: 'line',
    color: '#06C755',
    site: 'https://developers.line.biz/console/',
    fields: [
      { key: 'channelAccessToken', secret: true, pattern: /^\S+$/ },
      { key: 'channelSecret', secret: true, pattern: /^\S+$/ },
    ],
  },
]

export const FEISHU_SITES: Record<string, string> = {
  feishu: 'https://open.feishu.cn/app',
  lark: 'https://open.larksuite.com/app',
}

export function findChatApp(id: string): ChatApp | undefined {
  return CHAT_APPS.find((app) => app.id === id)
}

/** Trimmed values for the app's fields, and the fields that are missing or do not look right. */
export function readFields(app: ChatApp, input: Record<string, unknown>) {
  const values: Record<string, string> = {}
  const invalid: string[] = []
  for (const { key, pattern, optional, options } of app.fields) {
    const value = typeof input[key] === 'string' ? input[key].trim() : (options?.[0] ?? '')
    values[key] = value
    const ok = value === '' ? Boolean(optional) : options ? options.includes(value) : (pattern?.test(value) ?? true)
    if (!ok) invalid.push(key)
  }
  return { values, invalid }
}

/** Why a chat app could not be connected. */
export type ConnectFailure = 'invalid' | 'rejected' | 'failed'

export type ConnectResult =
  | {
      success: true
      /** New senders must be approved before the bot answers them. */
      approvalRequired: boolean
      /** The chat app could not be asked whether the values are right. */
      unchecked?: true
    }
  | {
      success: false
      reason: ConnectFailure
      detail?: string
      /** The values the chat app does not accept. */
      fields?: string[]
    }

/** Progress of a WeChat login, sent to the setup dialog. */
export type WeChatLoginEvent =
  | { state: 'installing' }
  /** A QR code to scan; WeChat replaces it when it expires. */
  | { state: 'scan'; image: string }
  /** WeChat on the phone shows a number that has to be typed in. */
  | { state: 'code'; wrong: boolean }
  | { state: 'connected' }
  | { state: 'failed'; reason?: string }
