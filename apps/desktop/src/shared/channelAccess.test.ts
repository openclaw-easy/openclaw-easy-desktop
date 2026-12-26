import { describe, expect, it } from 'vitest'
import {
  accessProblem,
  applyMergePatch,
  buildAccessPatch,
  buildConfigPatch,
  closeToStrangers,
  isRoomId,
  readChannelAccess,
  removedArrayPaths,
  whatsAppSetupPatch,
  type AccessChange,
  type GroupAccess,
  type WhatsAppUse,
} from './channelAccess'

const ROOMS: Record<string, [string, string]> = {
  telegram: ['-1001111111111', '-1002222222222'],
  whatsapp: ['120363000000000001@g.us', '120363000000000002@g.us'],
  line: [`C${'a'.repeat(32)}`, `C${'b'.repeat(32)}`],
  feishu: ['oc_aaa', 'oc_bbb'],
  discord: ['100000000000000001', '100000000000000002'],
  slack: ['C0AAAAAAA', 'C0BBBBBBB'],
}
const GROUP_CHANNELS = Object.keys(ROOMS)

function save(channelId: string, entry: any, change: AccessChange) {
  const patch = buildAccessPatch(channelId, entry, change)
  return { patch, entry: applyMergePatch(entry, patch) as any }
}
const groups = (over: Partial<GroupAccess>): GroupAccess => ({
  scope: 'none',
  rooms: [],
  everyone: true,
  people: [],
  requireMention: true,
  ...over,
})

describe('readChannelAccess', () => {
  it('shows a newly connected bot as closed to groups', () => {
    for (const channel of GROUP_CHANNELS) {
      const access = readChannelAccess(channel, { enabled: true, dmPolicy: 'pairing' })
      expect(access.dmPolicy).toBe('pairing')
      expect(access.groups?.scope, channel).toBe('none')
    }
  })

  it('shows that an open WhatsApp number also answers in every group', () => {
    expect(readChannelAccess('whatsapp', { dmPolicy: 'open', allowFrom: ['*'] }).groups).toMatchObject({
      scope: 'any',
      everyone: true,
      requireMention: true,
    })
  })

  it('shows the server a Discord bot was connected to', () => {
    const guilds = { '100000000000000001': { requireMention: false } }
    expect(readChannelAccess('discord', { groupPolicy: 'allowlist', guilds }).groups).toMatchObject({
      scope: 'listed',
      rooms: ['100000000000000001'],
      people: null,
      requireMention: false,
    })
  })

  it('has no group settings for a chat app it does not know', () => {
    expect(readChannelAccess('openclaw-weixin', { enabled: true }).groups).toBeNull()
  })
})

describe('buildAccessPatch', () => {
  it.each(GROUP_CHANNELS)('saves what was chosen and reads it back (%s)', (channel) => {
    const [first, second] = ROOMS[channel]
    const canPickPeople = readChannelAccess(channel, {}).groups!.people !== null
    const people = canPickPeople ? ['person-1'] : null
    const choices: GroupAccess[] = [
      groups({ scope: 'listed', rooms: [first, second], people: people && [] }),
      groups({ scope: 'listed', rooms: [second], people: people && [], requireMention: false }),
      groups({ scope: 'any', people: people && [] }),
      groups({ scope: 'any', people: people && [], requireMention: false }),
      ...(people
        ? [
            groups({ scope: 'listed', rooms: [first], everyone: false, people }),
            groups({ scope: 'any', everyone: false, people }),
          ]
        : []),
      groups({ scope: 'none' }),
    ]
    let entry: any = { enabled: true, dmPolicy: 'pairing' }
    for (const choice of [...choices, ...[...choices].reverse()]) {
      entry = save(channel, entry, { groups: choice }).entry
      const saved = readChannelAccess(channel, entry).groups!
      expect(saved.scope).toBe(choice.scope)
      if (choice.scope === 'none') continue
      expect(saved.requireMention).toBe(choice.requireMention)
      if (choice.scope === 'listed') expect([...saved.rooms].sort()).toEqual(choice.rooms)
      if (people) {
        expect(saved.everyone).toBe(choice.everyone)
        if (!choice.everyone) expect(saved.people).toEqual(people)
      }
    }
  })

  it.each(['discord', 'slack'])('never writes a sender list %s rejects', (channel) => {
    const { entry } = save(channel, { dmPolicy: 'pairing' }, {
      groups: groups({ scope: 'listed', rooms: [ROOMS[channel][0]], people: null }),
    })
    expect(entry).not.toHaveProperty('groupAllowFrom')
  })

  it('writes only what changed', () => {
    const entry = { enabled: true, dmPolicy: 'pairing', botToken: 'x', groups: { '-1001': { systemPrompt: 'hi' } } }
    expect(save('telegram', entry, {}).patch).toEqual({})
    expect(save('telegram', entry, { dmPolicy: 'disabled' }).patch).toEqual({ dmPolicy: 'disabled' })
  })

  it('keeps other settings of a group it changes', () => {
    const entry = {
      dmPolicy: 'pairing',
      guilds: { '100000000000000001': { slug: 'home', channels: { '5': { enabled: true } } } },
    }
    const saved = save('discord', entry, {
      groups: groups({ scope: 'listed', rooms: ['100000000000000001'], people: null, requireMention: false }),
    }).entry
    expect(saved.guilds['100000000000000001']).toEqual({
      slug: 'home',
      channels: { '5': { enabled: true } },
      requireMention: false,
    })
  })

  it('does not change groups when only direct messages change', () => {
    const open = { dmPolicy: 'open', allowFrom: ['*'] }
    const before = readChannelAccess('whatsapp', open).groups
    const closed = save('whatsapp', open, { dmPolicy: 'pairing' }).entry
    expect(closed.allowFrom ?? []).not.toContain('*')
    expect(readChannelAccess('whatsapp', closed).groups).toEqual(before)

    const fresh = { dmPolicy: 'pairing' }
    const approved = save('whatsapp', fresh, { allowFrom: ['+15550100'] }).entry
    expect(readChannelAccess('whatsapp', approved)).toMatchObject({
      allowFrom: ['+15550100'],
      groups: { scope: 'none' },
    })
  })

  it('keeps approved people when the policy changes', () => {
    const entry = { dmPolicy: 'pairing', allowFrom: ['42'] }
    expect(save('telegram', entry, { dmPolicy: 'allowlist' }).entry).toMatchObject({
      dmPolicy: 'allowlist',
      allowFrom: ['42'],
    })
    const opened = save('telegram', entry, { dmPolicy: 'open' }).entry
    expect(opened.allowFrom).toEqual(['42', '*'])
    expect(save('telegram', opened, { dmPolicy: 'pairing' }).entry.allowFrom).toEqual(['42'])
  })
})

describe('closeToStrangers', () => {
  const close = (channelId: string, entry: any) =>
    readChannelAccess(channelId, save(channelId, entry, closeToStrangers(readChannelAccess(channelId, entry))!).entry)

  it('stops an open bot from answering strangers in chats and in every group', () => {
    const closed = close('whatsapp', { dmPolicy: 'open', allowFrom: ['*', '+4900000001'] })
    expect(closed).toMatchObject({ dmPolicy: 'pairing', allowFrom: ['+4900000001'], groups: { scope: 'none' } })
  })

  it('keeps the server the owner picked for a Discord bot', () => {
    const guilds = { '100000000000000001': { requireMention: false } }
    const closed = close('discord', { dmPolicy: 'open', allowFrom: ['*'], groupPolicy: 'allowlist', guilds })
    expect(closed).toMatchObject({ dmPolicy: 'pairing', groups: { scope: 'listed', rooms: ['100000000000000001'] } })
  })

  it('has nothing to do for a bot that is off or already closed', () => {
    expect(closeToStrangers(readChannelAccess('telegram', { dmPolicy: 'pairing' }))).toBeNull()
    expect(closeToStrangers(readChannelAccess('telegram', { enabled: false, dmPolicy: 'open', allowFrom: ['*'] }))).toBeNull()
  })
})

describe('owners', () => {
  const config = (ownerAllowFrom?: any[]) => ({
    channels: { telegram: { dmPolicy: 'pairing', allowFrom: ['1', '2'] }, discord: { dmPolicy: 'pairing' } },
    commands: { native: 'auto', ...(ownerAllowFrom ? { ownerAllowFrom } : {}) },
  })
  const apply = (channelId: string, before: any, change: AccessChange) =>
    applyMergePatch(before, buildConfigPatch(channelId, before, change)) as any

  it('finds the owner of each chat app in every form upstream accepts', () => {
    const owners = ['telegram:1', 'account:telegram:default:2', 'discord:user:3', 'account:discord:default:4', 5, 'slack:6']
    expect(readChannelAccess('telegram', {}, owners).owners).toEqual(['1', '2'])
    expect(readChannelAccess('discord', {}, owners).owners).toEqual(['3', '4'])
  })

  it('makes nobody the owner unless asked', () => {
    expect(apply('telegram', config(), { allowFrom: ['1', '2', '3'] }).commands).toEqual({ native: 'auto' })
  })

  it('adds an owner next to the one from another chat app', () => {
    const next = apply('telegram', config(['discord:user:9']), { owners: ['1'] })
    expect(next.commands).toEqual({ native: 'auto', ownerAllowFrom: ['discord:user:9', 'telegram:1'] })
    expect(next.channels.telegram).toEqual({ dmPolicy: 'pairing', allowFrom: ['1', '2'] })
  })

  it('lets a Discord or Slack owner answer approval questions there, unless that was turned off', () => {
    const next = apply('discord', config(), { allowFrom: ['7'], owners: ['7'] })
    expect(next.commands.ownerAllowFrom).toEqual(['discord:user:7'])
    expect(next.channels.discord.execApprovals).toEqual({ enabled: 'auto' })

    const off: any = config()
    off.channels.discord.execApprovals = { enabled: false }
    expect(apply('discord', off, { owners: ['7'] }).channels.discord.execApprovals).toEqual({ enabled: false })
  })

  it('takes ownership away together with access, and leaves other owners alone', () => {
    const before = config(['discord:user:9', 'telegram:1', 'account:telegram:default:2'])
    expect(apply('telegram', before, { allowFrom: ['2'] }).commands.ownerAllowFrom).toEqual([
      'discord:user:9',
      'account:telegram:default:2',
    ])
    expect(apply('telegram', config(['telegram:1']), { allowFrom: [] }).commands).toEqual({ native: 'auto' })
  })
})

describe('accessProblem', () => {
  it('blocks saving an incomplete choice', () => {
    expect(() => buildAccessPatch('telegram', {}, { dmPolicy: 'allowlist' })).toThrow('dm-people')
  })

  const base = readChannelAccess('telegram', { dmPolicy: 'pairing' })

  it('stops choices the Gateway would refuse or that let nobody in', () => {
    expect(accessProblem({ ...base, dmPolicy: 'allowlist' })).toBe('dm-people')
    expect(accessProblem({ ...base, groups: groups({ scope: 'listed' }) })).toBe('rooms')
    expect(accessProblem({ ...base, groups: groups({ scope: 'any', everyone: false }) })).toBe('group-people')
  })

  it('accepts complete choices', () => {
    expect(accessProblem(base)).toBeNull()
    expect(accessProblem({ ...base, dmPolicy: 'allowlist', allowFrom: ['42'] })).toBeNull()
    expect(accessProblem({ ...base, groups: groups({ scope: 'listed', rooms: ['-1001'] }) })).toBeNull()
  })
})

describe('isRoomId', () => {
  it('tells a group ID from a person ID', () => {
    for (const channel of GROUP_CHANNELS) expect(isRoomId(channel, ROOMS[channel][0]), channel).toBe(true)
    expect(isRoomId('telegram', '123456')).toBe(false)
    expect(isRoomId('whatsapp', '+15550100')).toBe(false)
    expect(isRoomId('line', `U${'a'.repeat(32)}`)).toBe(false)
  })
})

describe('removedArrayPaths', () => {
  it('names every list that loses entries, so the Gateway accepts the change', () => {
    const before = { allowFrom: ['a', 'b'], keep: ['x'], groups: { g: { allowFrom: ['*'] } } }
    const after = { allowFrom: ['b', 'c'], keep: ['x', 'y'], groups: {} }
    expect(removedArrayPaths(before, after, 'channels.line').sort()).toEqual([
      'channels.line.allowFrom',
      'channels.line.groups.g.allowFrom',
    ])
  })
})

describe('whatsAppSetupPatch', () => {
  const link = (whatsapp: any, use: WhatsAppUse) => {
    const config = whatsapp ? { channels: { whatsapp } } : {}
    return (applyMergePatch(config, whatsAppSetupPatch(config, use)) as any).channels.whatsapp
  }

  it("keeps the assistant silent towards the owner's contacts and groups on their own number", () => {
    const own = { enabled: true, selfChatMode: true, dmPolicy: 'allowlist', groupPolicy: 'disabled' }
    expect(link(undefined, 'own')).toEqual(own)
    expect(link({ enabled: true, dmPolicy: 'open', allowFrom: ['*', '+15550100'], groupPolicy: 'open' }, 'own')).toEqual(own)
  })

  it('keeps the access settings when the same own number is linked again', () => {
    const own = { enabled: true, selfChatMode: true, dmPolicy: 'allowlist', allowFrom: ['+15550100'], groupPolicy: 'allowlist' }
    expect(link(own, 'own')).toEqual(own)
  })

  it('asks for approval on a new separate number, also after using the own number', () => {
    expect(link(undefined, 'separate')).toEqual({ enabled: true, selfChatMode: false, dmPolicy: 'pairing' })
    expect(link(link(undefined, 'own'), 'separate').dmPolicy).toBe('pairing')
    expect(link({ enabled: false, dmPolicy: 'open', allowFrom: ['*', '+15550100'] }, 'separate')).toMatchObject({
      enabled: true,
      dmPolicy: 'pairing',
      allowFrom: ['+15550100'],
    })
  })

  it('leaves the choice of a bot that is only linked again alone', () => {
    for (const access of [
      { dmPolicy: 'open', allowFrom: ['*'] },
      { dmPolicy: 'allowlist', allowFrom: ['+15550100'] },
      { dmPolicy: 'disabled' },
    ]) {
      expect(link({ enabled: true, ...access }, 'separate')).toEqual({ enabled: true, selfChatMode: false, ...access })
    }
  })
})
