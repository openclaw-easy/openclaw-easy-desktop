import { describe, it, expect } from 'vitest'
import {
  applyConnectAccess,
  connectedChatApps,
  migrateRejectedChannelFields,
} from './channel-config'
import { readChannelAccess } from '../../shared/channelAccess'

describe('applyConnectAccess', () => {
  it('starts a new bot in approval mode', () => {
    const entry: any = { enabled: true }
    expect(applyConnectAccess(entry, false)).toEqual({ approvalRequired: true })
    expect(entry).toEqual({ enabled: true, dmPolicy: 'pairing' })
  })

  it('does not inherit open access left behind by a disconnected bot', () => {
    const entry: any = { dmPolicy: 'open', allowFrom: ['*'] }
    applyConnectAccess(entry, false)
    expect(entry).toEqual({ dmPolicy: 'pairing' })
  })

  it('keeps people the owner listed by id when a bot is reconnected', () => {
    const entry: any = { dmPolicy: 'open', allowFrom: ['*', '12345', 678] }
    applyConnectAccess(entry, false)
    expect(entry).toEqual({ dmPolicy: 'pairing', allowFrom: ['12345', '678'] })
  })

  it.each([
    [{ dmPolicy: 'allowlist', allowFrom: ['12345'] }],
    [{ dmPolicy: 'disabled' }],
  ])('never loosens a stricter saved policy: %j', (saved) => {
    const entry: any = { ...saved }
    expect(applyConnectAccess(entry, false)).toEqual({ approvalRequired: false })
    expect(entry).toEqual(saved)
  })

  it('treats an allowlist that only holds "*" as open, so a new bot asks for approval', () => {
    const entry: any = { dmPolicy: 'allowlist', allowFrom: ['*'] }
    applyConnectAccess(entry, false)
    expect(entry).toEqual({ dmPolicy: 'pairing' })
  })

  it.each([
    [{ dmPolicy: 'open', allowFrom: ['*'] }, false],
    [{ dmPolicy: 'allowlist', allowFrom: ['12345'] }, false],
    [{ dmPolicy: 'pairing' }, true],
    [{}, true],
  ])('leaves a connected bot exactly as it is: %j', (saved, approvalRequired) => {
    const entry: any = { ...saved }
    expect(applyConnectAccess(entry, true)).toEqual({ approvalRequired })
    expect(entry).toEqual(saved)
  })
})

describe('connectedChatApps', () => {
  it('lists chat apps that are on and have what they need to sign in', () => {
    const channels = {
      defaults: { groupPolicy: 'disabled' },
      telegram: { botToken: 't' },
      discord: { token: 'd', enabled: true },
      slack: { accounts: { work: { botToken: 's' } } },
      feishu: { accounts: { main: { appId: 'cli', appSecret: 's' } } },
      line: { channelAccessToken: { source: 'env', id: 'LINE_TOKEN' } },
      whatsapp: { dmPolicy: 'pairing' },
    }
    expect(connectedChatApps({ channels })).toEqual(['telegram', 'discord', 'slack', 'feishu', 'line', 'whatsapp'])
  })

  it('still sees a Discord token saved by older app versions', () => {
    expect(connectedChatApps({ channels: { discord: { botToken: 'old' } } })).toEqual(['discord'])
  })

  it.each([
    [undefined],
    [{}],
    [{ channels: { telegram: { botToken: '  ' } } }],
    [{ channels: { telegram: null, line: {}, feishu: { accounts: {} } } }],
    [{ channels: { telegram: { botToken: 't', enabled: false }, whatsapp: { enabled: false } } }],
  ])('lists nothing for %j', (config) => {
    expect(connectedChatApps(config)).toEqual([])
  })
})

describe('migrateRejectedChannelFields', () => {
  it('moves the rejected Discord token and asks for approval, since that bot could never run', () => {
    const config: any = {
      channels: {
        discord: { enabled: true, botToken: 'd', dmPolicy: 'open', allowFrom: ['*'], guilds: { '1': {} } },
      },
    }
    const result = migrateRejectedChannelFields(config)
    expect(result.changed).toBe(true)
    expect(config.channels.discord).toEqual({
      enabled: true,
      token: 'd',
      dmPolicy: 'pairing',
      guilds: { '1': {} },
    })
  })

  it('keeps the access of a Discord bot that already had a working token', () => {
    const config: any = {
      channels: { discord: { token: 'old', botToken: 'new', dmPolicy: 'open', allowFrom: ['*'] } },
    }
    migrateRejectedChannelFields(config)
    expect(config.channels.discord).toEqual({ token: 'new', dmPolicy: 'open', allowFrom: ['*'] })
  })

  it('renames the rejected Feishu bot name without touching access', () => {
    const config: any = {
      channels: {
        feishu: { dmPolicy: 'open', allowFrom: ['*'], accounts: { main: { appId: 'a', botName: 'Helper' } } },
      },
    }
    expect(migrateRejectedChannelFields(config).changed).toBe(true)
    expect(config.channels.feishu).toEqual({
      dmPolicy: 'open',
      allowFrom: ['*'],
      accounts: { main: { appId: 'a', name: 'Helper' } },
    })
  })

  it.each(['discord', 'slack'])('removes the group list that stops the Gateway from starting (%s)', (channel) => {
    const config: any = {
      channels: { [channel]: { dmPolicy: 'pairing', groupPolicy: 'allowlist', groupAllowFrom: [], accounts: { x: { groupAllowFrom: ['1'] } } } },
    }
    expect(migrateRejectedChannelFields(config).changed).toBe(true)
    expect(config.channels[channel]).toEqual({ dmPolicy: 'pairing', groupPolicy: 'allowlist', accounts: { x: {} } })
  })

  it.each([
    ['telegram', '-1001234567890', '42'],
    ['line', `C${'a'.repeat(32)}`, `U${'b'.repeat(32)}`],
  ])('moves a group saved in the list of people to the list of groups (%s)', (channel, room, person) => {
    const config: any = {
      channels: { [channel]: { dmPolicy: 'open', allowFrom: ['*'], groupPolicy: 'allowlist', groupAllowFrom: [room, person] } },
    }
    expect(migrateRejectedChannelFields(config).changed).toBe(true)
    expect(Object.keys(config.channels[channel].groups)).toEqual([room])
    expect(readChannelAccess(channel, config.channels[channel]).groups).toMatchObject({
      scope: 'listed',
      rooms: [room],
      everyone: false,
      people: [person],
    })
    expect(migrateRejectedChannelFields(config).changed).toBe(false)
  })

  it.each([
    ['open', ['*'], 'listed'],
    ['pairing', undefined, 'none'],
  ])('lets into a moved group only who may already message the bot (%s)', (dmPolicy, allowFrom, scope) => {
    for (const [channel, room] of [['telegram', '-1001234567890'], ['line', `C${'a'.repeat(32)}`]]) {
      const config: any = { channels: { [channel]: { dmPolicy, allowFrom, groupPolicy: 'allowlist', groupAllowFrom: [room] } } }
      migrateRejectedChannelFields(config)
      expect(readChannelAccess(channel, config.channels[channel]).groups, channel).toMatchObject({ scope, rooms: [room] })
    }
  })

  it('does not shut a bot out of groups it answers in today', () => {
    for (const [channel, entry] of [
      ['telegram', { groupPolicy: 'open', groupAllowFrom: ['-1001234567890'] }],
      ['whatsapp', { groupAllowFrom: ['120363000000000001@g.us', '+15550100'] }],
    ] as const) {
      const config: any = { channels: { [channel]: structuredClone(entry) } }
      expect(migrateRejectedChannelFields(config).changed).toBe(false)
      expect(config.channels[channel]).toEqual(entry)
    }
  })

  it('never logs a token', () => {
    const { warnings } = migrateRejectedChannelFields({ channels: { discord: { botToken: 'secret-value' } } })
    expect(warnings.length).toBeGreaterThan(0)
    expect(warnings.join('\n')).not.toContain('secret-value')
  })

  it('does nothing on a clean or malformed config, and nothing on a second run', () => {
    const clean: any = { channels: { telegram: { botToken: 't', dmPolicy: 'open', allowFrom: ['*'] } } }
    const before = JSON.stringify(clean)
    expect(migrateRejectedChannelFields(clean)).toEqual({ changed: false, warnings: [] })
    expect(JSON.stringify(clean)).toBe(before)

    for (const config of [undefined, {}, { channels: null }, { channels: { discord: 'x', feishu: { accounts: [] } } }]) {
      expect(migrateRejectedChannelFields(config as any)).toEqual({ changed: false, warnings: [] })
    }

    const once: any = { channels: { discord: { botToken: 'd' } } }
    migrateRejectedChannelFields(once)
    expect(migrateRejectedChannelFields(once).changed).toBe(false)
  })
})
