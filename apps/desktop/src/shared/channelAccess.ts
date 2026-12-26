/**
 * Who can use a chat app's bot, read from and written to `channels.<id>` in
 * the assistant's config. Each chat app lists its groups in a different place,
 * and upstream refuses to start on a field it does not know, so nothing outside
 * this file should write these fields.
 */

export type DmPolicy = 'open' | 'pairing' | 'allowlist' | 'disabled'
export const DM_POLICIES: readonly DmPolicy[] = ['pairing', 'allowlist', 'open', 'disabled']

export type GroupScope = 'none' | 'listed' | 'any'
export const GROUP_SCOPES: readonly GroupScope[] = ['none', 'listed', 'any']

/** What the bot does in groups today, whichever fields that comes from. */
export interface GroupAccess {
  scope: GroupScope
  /** Group, server or channel IDs, depending on the chat app. */
  rooms: string[]
  everyone: boolean
  /** Who may use the bot in groups when not everyone may; null = no such setting for this chat app. */
  people: string[] | null
  requireMention: boolean
}

export interface ChannelAccess {
  channelId: string
  enabled: boolean
  dmPolicy: DmPolicy
  /** People listed by ID, without the "*" that stands for everyone. */
  allowFrom: string[]
  /** null = this app does not know the chat app's group settings. */
  groups: GroupAccess | null
  /** People with the owner's rights: reminders, settings, approving actions. */
  owners: string[]
}

type Entry = Record<string, any>
type Patch = Record<string, any>

interface GroupLayout {
  /** Map that lists the rooms. */
  map: 'groups' | 'guilds' | 'channels'
  roomId: RegExp
  /** Where the people who may use the bot in groups are listed. */
  people: 'groupAllowFrom' | 'groupSenderAllowFrom' | 'per-room' | null
  /** The mention rule sits next to the map instead of inside each room. */
  mentionOnChannel?: boolean
}

const LAYOUTS: Record<string, GroupLayout> = {
  telegram: { map: 'groups', roomId: /^-\d+$/, people: 'groupAllowFrom' },
  whatsapp: { map: 'groups', roomId: /^[\d-]+@g\.us$/, people: 'groupAllowFrom' },
  line: { map: 'groups', roomId: /^[CR][0-9a-f]{32}$/, people: 'per-room' },
  feishu: { map: 'groups', roomId: /^oc_\w+$/, people: 'groupSenderAllowFrom', mentionOnChannel: true },
  discord: { map: 'guilds', roomId: /^\d{15,21}$/, people: null },
  slack: { map: 'channels', roomId: /^[CG][A-Z0-9]{6,}$/, people: null, mentionOnChannel: true },
}

export function isEntry(value: unknown): value is Entry {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function idList(value: unknown): string[] {
  return Array.isArray(value) ? value.map((id) => String(id).trim()).filter(Boolean) : []
}

export function withoutWildcard(value: unknown): string[] {
  return idList(value).filter((id) => id !== '*')
}

export function isRoomId(channelId: string, value: string): boolean {
  return LAYOUTS[channelId]?.roomId.test(value) ?? false
}

function roomMap(entry: Entry, layout: GroupLayout): Record<string, Entry> {
  const map = isEntry(entry[layout.map]) ? entry[layout.map] : {}
  return Object.fromEntries(Object.entries(map).map(([id, room]) => [id, isEntry(room) ? room : {}]))
}

function readGroups(channelId: string, entry: Entry): GroupAccess | null {
  const layout = LAYOUTS[channelId]
  if (!layout) return null

  const map = roomMap(entry, layout)
  const { '*': anyRoom, ...listed } = map
  const policy = entry.groupPolicy === 'allowall' ? 'open' : (entry.groupPolicy ?? 'allowlist')
  let rooms = Object.keys(listed).filter((id) => listed[id].enabled !== false)

  let senders: string[] = ['*']
  let admitsAnyRoom = policy === 'open' || Boolean(anyRoom)
  if (layout.people === 'groupAllowFrom') {
    const own = entry.groupAllowFrom
    // Without a list of its own, a group uses the direct-message list.
    const inherits = channelId === 'whatsapp' ? idList(own).length === 0 : own === undefined
    senders = policy === 'open' ? ['*'] : idList(inherits ? entry.allowFrom : own)
    const hasMap = Object.keys(map).length > 0
    admitsAnyRoom = Boolean(anyRoom) || (!hasMap && (policy === 'open' || channelId === 'whatsapp'))
  } else if (layout.people === 'groupSenderAllowFrom') {
    senders = idList(entry.groupSenderAllowFrom)
    if (senders.length === 0) senders = ['*']
    const chats = idList(entry.groupAllowFrom)
    admitsAnyRoom ||= chats.includes('*')
    rooms = [...new Set([...rooms, ...withoutWildcard(chats)])]
  } else if (layout.people === 'per-room' && policy !== 'open') {
    const shared = idList(anyRoom?.allowFrom ?? entry.groupAllowFrom)
    admitsAnyRoom = shared.length > 0
    senders = admitsAnyRoom ? shared : [...new Set(rooms.flatMap((id) => idList(listed[id].allowFrom)))]
  }

  const everyone = senders.includes('*')
  const admitsRooms = admitsAnyRoom || rooms.length > 0
  const scope: GroupScope =
    policy === 'disabled' || !admitsRooms || senders.length === 0 ? 'none' : admitsAnyRoom ? 'any' : 'listed'

  const fallback =
    anyRoom?.requireMention ??
    (layout.mentionOnChannel ? entry.requireMention : undefined) ??
    !(channelId === 'feishu' && policy === 'open')
  const requireMention =
    scope === 'any' || rooms.length === 0
      ? fallback
      : rooms.every((id) => listed[id]?.requireMention ?? fallback)

  return { scope, rooms, everyone, people: layout.people && withoutWildcard(senders), requireMention }
}

/** Chat apps that need "user:" to tell a person from a channel. */
const USER_PREFIXED = new Set(['discord', 'slack'])

/** How to address a person on a chat app, for messages and for `commands.ownerAllowFrom`. */
export function userTarget(channelId: string, id: string): string {
  return USER_PREFIXED.has(channelId) ? `user:${id}` : id
}

/** The person an entry of `commands.ownerAllowFrom` names, or null when it is about another chat app. */
function ownerId(channelId: string, entry: unknown): string | null {
  const [, id] = new RegExp(`^(?:account:${channelId}:[^:]+|${channelId}):(.+)$`, 'i').exec(String(entry).trim()) ?? []
  if (!id) return null
  return USER_PREFIXED.has(channelId) ? id.replace(/^user:/i, '') : id
}

export function readChannelAccess(channelId: string, entry: unknown, ownerAllowFrom?: unknown): ChannelAccess {
  const source = isEntry(entry) ? entry : {}
  const configured: DmPolicy = DM_POLICIES.includes(source.dmPolicy) ? source.dmPolicy : 'pairing'
  // "*" lets every sender in, whatever the policy says.
  const admitsAnyone = configured !== 'disabled' && idList(source.allowFrom).includes('*')
  return {
    channelId,
    enabled: source.enabled !== false,
    dmPolicy: admitsAnyone ? 'open' : configured,
    allowFrom: withoutWildcard(source.allowFrom),
    groups: readGroups(channelId, source),
    owners: idList(ownerAllowFrom).flatMap((owner) => ownerId(channelId, owner) ?? []),
  }
}

export type AccessProblem = 'dm-people' | 'rooms' | 'group-people'

/** Why a choice cannot be saved yet, or null. */
export function accessProblem(access: ChannelAccess): AccessProblem | null {
  if (access.dmPolicy === 'allowlist' && access.allowFrom.length === 0) return 'dm-people'
  const groups = access.groups
  if (!groups || groups.scope === 'none') return null
  if (groups.scope === 'listed' && groups.rooms.length === 0) return 'rooms'
  if (groups.people && !groups.everyone && groups.people.length === 0) return 'group-people'
  return null
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

function sameIds(a: string[], b: string[]): boolean {
  return same([...a].sort(), [...b].sort())
}

function sameGroups(a: GroupAccess | null, b: GroupAccess | null): boolean {
  if (!a || !b) return a === b
  if (a.scope !== b.scope || a.scope === 'none') return a.scope === b.scope
  return (
    a.requireMention === b.requireMention &&
    (a.scope === 'any' || sameIds(a.rooms, b.rooms)) &&
    (a.people === null || (a.everyone === b.everyone && (a.everyone || sameIds(a.people, b.people ?? []))))
  )
}

function groupPatch(channelId: string, entry: Entry, next: GroupAccess): Patch {
  if (next.scope === 'none') return { groupPolicy: 'disabled' }

  const layout = LAYOUTS[channelId]
  const map = roomMap(entry, layout)
  const any = next.scope === 'any'
  const senders = next.everyone ? ['*'] : (next.people ?? [])
  const limitsPeople = layout.people !== null && !next.everyone
  // Feishu reads the policy for the group only; its people list always applies.
  const open = any && (!limitsPeople || layout.people === 'groupSenderAllowFrom')
  const patch: Patch = { groupPolicy: open ? 'open' : 'allowlist' }

  const rooms: Patch = {}
  const kept = any ? Object.keys(map).filter((id) => id !== '*') : next.rooms
  if (!any) {
    for (const id of Object.keys(map)) if (!next.rooms.includes(id)) rooms[id] = null
  }
  for (const id of kept) {
    const room: Patch = {}
    if (!any && map[id]?.enabled === false) room.enabled = true
    if (layout.mentionOnChannel) {
      if (map[id]?.requireMention !== undefined) room.requireMention = null
    } else if (map[id]?.requireMention !== undefined || !next.requireMention) {
      room.requireMention = next.requireMention
    }
    if (layout.people === 'per-room') {
      if (!any) room.allowFrom = senders
      else if (map[id]?.allowFrom !== undefined) room.allowFrom = null
    }
    if (!any || Object.keys(room).length > 0) rooms[id] = room
  }
  if (any && !layout.mentionOnChannel) {
    rooms['*'] = { requireMention: next.requireMention }
    if (map['*']?.allowFrom !== undefined) rooms['*'].allowFrom = null
  } else if (any && map['*']?.requireMention !== undefined) {
    rooms['*'] = { requireMention: null }
  }
  if (Object.keys(rooms).length > 0) patch[layout.map] = rooms

  if (layout.mentionOnChannel) patch.requireMention = next.requireMention
  if (layout.people === 'groupAllowFrom') patch.groupAllowFrom = senders
  if (layout.people === 'per-room') patch.groupAllowFrom = any && limitsPeople ? senders : null
  if (layout.people === 'groupSenderAllowFrom') {
    patch.groupAllowFrom = null
    patch.groupSenderAllowFrom = limitsPeople ? senders : null
  }
  return patch
}

/** Drop the parts of a merge patch that would change nothing. */
function pruned(target: Entry, patch: Patch): Patch {
  const out: Patch = {}
  for (const [key, value] of Object.entries(patch)) {
    const current = target[key]
    if (value === null) {
      if (current !== undefined) out[key] = null
    } else if (isEntry(value) && isEntry(current)) {
      const inner = pruned(current, value)
      if (Object.keys(inner).length > 0) out[key] = inner
    } else if (!same(current, value)) {
      out[key] = value
    }
  }
  return out
}

export type AccessChange = Partial<Pick<ChannelAccess, 'dmPolicy' | 'allowFrom' | 'groups' | 'owners'>>

/**
 * JSON merge patch that applies `change` to `entry`. Groups keep working as
 * shown even when only the direct-message list changes, which some chat apps
 * would otherwise also apply to groups.
 */
export function buildAccessPatch(channelId: string, entry: unknown, change: AccessChange): Patch {
  const source = isEntry(entry) ? entry : {}
  const current = readChannelAccess(channelId, source)
  const next: ChannelAccess = { ...current, ...change }
  const problem = accessProblem(next)
  if (problem) throw new Error(`Incomplete access settings: ${problem}`)

  const patch: Patch = {}
  if (next.dmPolicy !== current.dmPolicy || !same(next.allowFrom, current.allowFrom)) {
    const people = withoutWildcard(next.allowFrom)
    const allowFrom = next.dmPolicy === 'open' ? [...people, '*'] : people
    patch.dmPolicy = next.dmPolicy
    patch.allowFrom = allowFrom.length > 0 ? allowFrom : null
  }
  const withDm = applyMergePatch(source, patch) as Entry
  if (next.groups && !sameGroups(readGroups(channelId, withDm), next.groups)) {
    Object.assign(patch, groupPatch(channelId, withDm, next.groups))
  }
  return pruned(source, patch)
}

/** The change that makes a bot answer only approved people, or null when strangers cannot use it by direct message. */
export function closeToStrangers({ enabled, dmPolicy, groups }: ChannelAccess): AccessChange | null {
  if (!enabled || dmPolicy !== 'open') return null
  const anyGroup = groups?.scope === 'any' && groups.everyone
  return { dmPolicy: 'pairing', ...(anyGroup ? { groups: { ...groups, scope: 'none' } } : {}) }
}

/** Whose WhatsApp the assistant is linked to: the owner's, or a number of its own. */
export type WhatsAppUse = 'own' | 'separate'

/**
 * Config change for linking WhatsApp. On the owner's own number the assistant
 * only answers in their chat with themselves: with any other policy it would
 * reply to every contact who writes to the owner. The Gateway adds the linked
 * number to `allowFrom` after the login.
 */
export function whatsAppSetupPatch(config: any, use: WhatsAppUse): Patch {
  const entry = isEntry(config?.channels?.whatsapp) ? config.channels.whatsapp : {}
  const { enabled, dmPolicy, allowFrom } = readChannelAccess('whatsapp', entry)
  const wasOwn = entry.selfChatMode === true
  const patch: Patch = { enabled: true, selfChatMode: use === 'own' }
  if (use === 'own') {
    patch.dmPolicy = 'allowlist'
    patch.allowFrom = wasOwn && allowFrom.length > 0 ? allowFrom : null
    if (!wasOwn) patch.groupPolicy = 'disabled'
  } else {
    const stricter = dmPolicy === 'disabled' || (dmPolicy === 'allowlist' && allowFrom.length > 0)
    const keep = !wasOwn && (stricter || (enabled && dmPolicy === 'open'))
    if (!keep) {
      patch.dmPolicy = 'pairing'
      patch.allowFrom = allowFrom.length > 0 ? allowFrom : null
    }
  }
  return { channels: { whatsapp: pruned(entry, patch) } }
}

/** Like buildAccessPatch, for the whole config, which is where owners are listed. */
export function buildConfigPatch(channelId: string, config: any, change: AccessChange): Patch {
  const entry = config?.channels?.[channelId]
  if (!isEntry(entry)) throw new Error(`Channel "${channelId}" is not configured`)
  const listed: unknown[] = Array.isArray(config.commands?.ownerAllowFrom) ? config.commands.ownerAllowFrom : []
  const current = readChannelAccess(channelId, entry, listed)
  const removed = change.allowFrom ? current.allowFrom.filter((id) => !change.allowFrom!.includes(id)) : []
  const owners = (change.owners ?? current.owners).filter((id) => !removed.includes(id))
  const added = owners.filter((id) => !current.owners.includes(id))

  const channel = buildAccessPatch(channelId, entry, change)
  if (added.length > 0 && USER_PREFIXED.has(channelId) && entry.execApprovals?.enabled === undefined) {
    channel.execApprovals = { enabled: 'auto' }
  }
  const patch: Patch = Object.keys(channel).length > 0 ? { channels: { [channelId]: channel } } : {}
  if (!sameIds(owners, current.owners)) {
    const ownerAllowFrom = [
      ...listed.filter((other) => {
        const id = ownerId(channelId, other)
        return id === null || owners.includes(id)
      }),
      ...added.map((id) => `${channelId}:${userTarget(channelId, id)}`),
    ]
    patch.commands = { ownerAllowFrom: ownerAllowFrom.length > 0 ? ownerAllowFrom : null }
  }
  return patch
}

export function applyMergePatch(target: unknown, patch: unknown): unknown {
  if (!isEntry(patch)) return patch
  const out: Entry = isEntry(target) ? { ...target } : {}
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete out[key]
    else out[key] = applyMergePatch(out[key], value)
  }
  return out
}

/** Paths of lists that lose entries; the Gateway wants each one confirmed. */
export function removedArrayPaths(before: unknown, after: unknown, path: string): string[] {
  if (Array.isArray(before)) {
    const kept = new Set((Array.isArray(after) ? after : []).map((item) => JSON.stringify(item)))
    return before.some((item) => !kept.has(JSON.stringify(item))) ? [path] : []
  }
  if (!isEntry(before)) return []
  return Object.entries(before).flatMap(([key, value]) =>
    removedArrayPaths(value, isEntry(after) ? after[key] : undefined, `${path}.${key}`),
  )
}
