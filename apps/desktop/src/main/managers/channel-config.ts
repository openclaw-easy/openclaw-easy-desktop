import { isEntry, isRoomId, withoutWildcard } from '../../shared/channelAccess'

type Entry = Record<string, any>

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null
}

/**
 * Direct-message access for a bot being connected. A bot that is already
 * connected keeps its settings; any other bot needs approval for new senders
 * unless the owner saved something stricter.
 */
export function applyConnectAccess(entry: Entry, wasConnected: boolean): { approvalRequired: boolean } {
  if (!wasConnected) {
    const listed = withoutWildcard(entry.allowFrom)
    const stricter =
      entry.dmPolicy === 'disabled' || (entry.dmPolicy === 'allowlist' && listed.length > 0)
    if (!stricter) entry.dmPolicy = 'pairing'
    if (listed.length > 0) entry.allowFrom = listed
    else delete entry.allowFrom
  }
  return { approvalRequired: (entry.dmPolicy ?? 'pairing') === 'pairing' }
}

const CREDENTIALS: Record<string, readonly string[]> = {
  telegram: ['botToken', 'tokenFile'],
  discord: ['token', 'botToken'],
  slack: ['botToken', 'appToken', 'userToken'],
  feishu: ['appId', 'appSecret'],
  line: ['channelAccessToken', 'channelSecret', 'tokenFile', 'secretFile'],
}

/** The channel itself and its accounts; either may hold credentials. */
function credentialHolders(entry: Entry): Entry[] {
  return [entry, ...(isEntry(entry.accounts) ? Object.values(entry.accounts) : [])].filter(isEntry)
}

function hasCredentials(channelId: string, entry: Entry): boolean {
  const keys = CREDENTIALS[channelId]
  if (!keys) return true
  return credentialHolders(entry).some((holder) =>
    keys.some((key) => isEntry(holder[key]) || nonEmptyString(holder[key]) !== null),
  )
}

/** Chat apps the assistant starts with this config. */
export function connectedChatApps(config: unknown): string[] {
  const channels = isEntry(config) && isEntry(config.channels) ? config.channels : {}
  return Object.keys(channels).filter((id) => {
    const entry = channels[id]
    return id !== 'defaults' && isEntry(entry) && entry.enabled !== false && hasCredentials(id, entry)
  })
}

/** Save the credentials of a chat app's bot; `values` holds the fields in shared/chatApps.ts. */
export function connectChatApp(
  config: Entry,
  channelId: string,
  values: Record<string, string>,
): { approvalRequired: boolean } {
  migrateRejectedChannelFields(config)
  config.channels ??= {}
  const entry: Entry = (config.channels[channelId] ??= {})
  const access = applyConnectAccess(entry, hasCredentials(channelId, entry))
  entry.enabled = true
  if (channelId === 'discord') {
    entry.token = values.token
    entry.guilds = { ...entry.guilds, [values.serverId]: entry.guilds?.[values.serverId] ?? {} }
  } else if (channelId === 'feishu') {
    const { name, ...credentials } = values
    entry.accounts = { ...entry.accounts, main: { ...credentials, ...(name ? { name } : {}), enabled: true } }
  } else {
    Object.assign(entry, values)
  }
  if (channelId === 'slack') {
    entry.mode = 'socket'
    config.plugins ??= {}
    config.plugins.entries ??= {}
    config.plugins.entries.slack = { ...config.plugins.entries.slack, enabled: true }
  }
  return access
}

/** Turn a chat app off and forget its credentials. Who may write to the bot stays saved for the next time. */
export function disconnectChatApp(config: any, channelId: string): boolean {
  const entry = config?.channels?.[channelId]
  if (!isEntry(entry)) return false
  for (const holder of credentialHolders(entry)) {
    for (const key of CREDENTIALS[channelId] ?? []) delete holder[key]
  }
  entry.enabled = false
  return true
}

export interface ChannelMigrationResult {
  changed: boolean
  warnings: string[]
}

/** Move channel fields older app versions wrote that upstream's schemas reject. */
export function migrateRejectedChannelFields(config: unknown): ChannelMigrationResult {
  const warnings: string[] = []
  const channels = isEntry(config) && isEntry(config.channels) ? config.channels : {}

  const discord = channels.discord
  if (isEntry(discord) && 'botToken' in discord) {
    const legacy = nonEmptyString(discord.botToken)
    const hadWorkingToken = Boolean(discord.token)
    delete discord.botToken
    if (legacy) {
      discord.token = legacy
      if (!hadWorkingToken) applyConnectAccess(discord, false)
    }
    warnings.push('Moved channels.discord.botToken to channels.discord.token')
  }

  const feishuAccounts = isEntry(channels.feishu) ? channels.feishu.accounts : undefined
  if (isEntry(feishuAccounts)) {
    for (const [id, account] of Object.entries(feishuAccounts)) {
      if (!isEntry(account) || !('botName' in account)) continue
      const legacy = nonEmptyString(account.botName)
      delete account.botName
      if (legacy && !nonEmptyString(account.name)) account.name = legacy
      warnings.push(`Moved channels.feishu.accounts.${id}.botName to name`)
    }
  }

  for (const channelId of ['discord', 'slack']) {
    const entry = channels[channelId]
    if (!isEntry(entry)) continue
    const accounts = isEntry(entry.accounts) ? Object.values(entry.accounts) : []
    for (const holder of [entry, ...accounts]) {
      if (!isEntry(holder) || !('groupAllowFrom' in holder)) continue
      delete holder.groupAllowFrom
      warnings.push(`Removed groupAllowFrom from channels.${channelId}, which does not support it`)
    }
  }

  for (const channelId of ['telegram', 'whatsapp', 'line']) {
    if (isEntry(channels[channelId]) && moveRoomsOutOfPeopleList(channelId, channels[channelId])) {
      warnings.push(`Moved group IDs in channels.${channelId}.groupAllowFrom to groups`)
    }
  }

  return { changed: warnings.length > 0, warnings }
}

/**
 * The access page used to save group IDs in the list of people allowed in
 * groups, where they match nobody. List them as groups instead, open to the
 * people listed next to them, or else to whoever may message the bot directly.
 */
function moveRoomsOutOfPeopleList(channelId: string, entry: Entry): boolean {
  const saved: unknown[] = Array.isArray(entry.groupAllowFrom) ? entry.groupAllowFrom : []
  const rooms = saved.map(String).filter((id) => isRoomId(channelId, id))
  if (rooms.length === 0) return false
  const people = saved.map(String).filter((id) => !rooms.includes(id))
  // Listing one group shuts out all others, so leave bots alone that answer in any group today.
  const answersAnywhere =
    entry.groupPolicy === 'open' || (channelId === 'whatsapp' && people.length > 0 && !isEntry(entry.groups))
  if (answersAnywhere) return false

  const groups: Entry = isEntry(entry.groups) ? entry.groups : {}
  entry.groups = groups
  for (const id of rooms) groups[id] ??= {}
  if (channelId === 'line') {
    const direct = Array.isArray(entry.allowFrom) ? entry.allowFrom.map(String) : []
    const senders = people.length > 0 ? people : direct
    for (const id of rooms) if (senders.length > 0) groups[id].allowFrom ??= senders
    delete entry.groupAllowFrom
  } else if (people.length > 0) {
    entry.groupAllowFrom = people
  } else {
    delete entry.groupAllowFrom
  }
  return true
}
