import { describe, it, expect, vi } from 'vitest'
import { AccessControlManager } from './access-control-manager'

function makeManager(config: any) {
  const store = { channels: config }
  const configManager = {
    loadConfig: vi.fn(async () => JSON.parse(JSON.stringify(store))),
    mutateConfig: vi.fn(async (mutator: (c: any) => boolean) => mutator(store) === true),
  }
  return { mgr: new AccessControlManager(configManager as any), store }
}

describe('AccessControlManager', () => {
  it('lists the configured chat apps with what they do today', async () => {
    const { mgr } = makeManager({
      defaults: { groupPolicy: 'open' },
      whatsapp: { enabled: true },
      telegram: { enabled: false, dmPolicy: 'open', allowFrom: ['*', 42] },
    })
    const { channels } = await mgr.getChannelAccess()
    expect(channels!.map((c) => c.channelId)).toEqual(['whatsapp', 'telegram'])
    expect(channels![0]).toMatchObject({ enabled: true, dmPolicy: 'pairing', allowFrom: [] })
    expect(channels![1]).toMatchObject({ enabled: false, dmPolicy: 'open', allowFrom: ['42'] })
  })

  it('really closes an open bot when the owner switches it to approval', async () => {
    const { mgr, store } = makeManager({ telegram: { botToken: 't', dmPolicy: 'open', allowFrom: ['*', '42'] } })
    expect(await mgr.setChannelAccess('telegram', { dmPolicy: 'pairing' })).toEqual({ success: true })
    expect(store.channels.telegram).toEqual({ botToken: 't', dmPolicy: 'pairing', allowFrom: ['42'] })
  })

  it('does not add a group list to a Slack or Discord bot', async () => {
    const { mgr, store } = makeManager({ slack: { botToken: 't', dmPolicy: 'pairing' } })
    await mgr.setChannelAccess('slack', { dmPolicy: 'disabled' })
    expect(store.channels.slack).toEqual({ botToken: 't', dmPolicy: 'disabled' })
  })

  it('refuses unknown chat apps, unknown policies and incomplete choices', async () => {
    const { mgr, store } = makeManager({ telegram: { enabled: true } })
    const results = [
      await mgr.setChannelAccess('signal', { dmPolicy: 'open' }),
      await mgr.setChannelAccess('telegram', { dmPolicy: 'bogus' as any }),
      await mgr.setChannelAccess('telegram', { dmPolicy: 'allowlist' }),
      await mgr.setChannelAccess('telegram', { groups: { scope: 'bogus' } as any }),
    ]
    expect(results.map((r) => r.success)).toEqual([false, false, false, false])
    expect(store.channels.telegram).toEqual({ enabled: true })
  })
})
