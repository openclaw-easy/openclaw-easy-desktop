import { describe, expect, it } from 'vitest'
import { AgentBindingManager } from './agent-binding-manager'
import type { ConfigManager } from './config-manager'

/** Holds the config in memory and, like the real one, lets one change finish before the next. */
function setup(bindings: any[] = []) {
  let saved: any = { agents: { entries: { main: {}, support: {}, 'bed-time': {} } }, bindings }
  let lock: Promise<unknown> = Promise.resolve()
  let writes = 0
  const loadConfig = async () => structuredClone(saved)
  const mutateConfig = (mutate: (config: any) => unknown) => {
    const next = lock.then(async () => {
      const config = await loadConfig()
      if ((await mutate(config)) === false) return false
      saved = config
      writes++
      return true
    })
    lock = next
    return next
  }
  const manager = new AgentBindingManager({ loadConfig, mutateConfig } as unknown as ConfigManager)
  return { manager, bindings: () => saved.bindings, writes: () => writes }
}

const rule = (channel: string, agentId: string, match = {}) => ({ agentId, match: { channel, ...match } })

describe('routing rules', () => {
  it('are listed as they are saved', async () => {
    const saved = [rule('telegram', 'main', { accountId: '*' }), rule('discord', 'support', { guildId: '7', roles: ['1'] })]
    expect(await setup(saved).manager.listAgentBindings()).toEqual({ success: true, bindings: saved })
  })

  it('are all kept when several are added at once', async () => {
    const { manager, bindings } = setup()
    const channels = ['telegram', 'discord', 'slack', 'whatsapp', 'feishu']
    const results = await Promise.all(channels.map((channel) => manager.addAgentBinding(rule(channel, 'support'))))
    expect(results.every((result) => result.success)).toBe(true)
    expect(bindings().map((binding: any) => binding.match.channel)).toEqual(channels)
  })

  it('need an agent that exists', async () => {
    const { manager, writes } = setup()
    const result = await manager.addAgentBinding(rule('telegram', 'ghost'))
    expect(result.success).toBe(false)
    expect(writes()).toBe(0)
  })

  it.each([
    [undefined, 'default'],
    ['default', undefined],
    ['*', '*'],
  ])('name the agent that already answers the same messages (%s, %s)', async (existing, added) => {
    const { manager, writes } = setup([rule('telegram', 'main', { accountId: existing })])
    const result = await manager.addAgentBinding(rule('telegram', 'support', { accountId: added }))
    expect(result).toMatchObject({ success: false, conflictWith: 'main' })
    expect(writes()).toBe(0)
  })

  it('may be narrower than an existing rule', async () => {
    const { manager, bindings } = setup([rule('telegram', 'main', { peer: { kind: 'direct', id: '5' } })])
    expect((await manager.addAgentBinding(rule('telegram', 'support', { accountId: '*' }))).success).toBe(true)
    expect(bindings()).toHaveLength(2)
  })

  it('are not added twice', async () => {
    const { manager, writes } = setup([rule('telegram', 'main')])
    expect((await manager.addAgentBinding(rule('telegram', 'main'))).success).toBe(true)
    expect(writes()).toBe(0)
  })
})

describe('removing a routing rule', () => {
  const all = rule('discord', 'support', { accountId: '*' })
  const person = rule('discord', 'support', { peer: { kind: 'direct', id: '5' } })
  const role = rule('discord', 'support', { guildId: '7', roles: ['1'] })
  const server = rule('discord', 'support', { guildId: '7' })
  const conversation = { ...person, type: 'acp', acp: { mode: 'persistent' } }

  it.each([all, person, role, server, conversation])('leaves every other rule of that agent (%j)', async (removed) => {
    const rules = [all, person, role, server, conversation]
    const { manager, bindings } = setup(rules)
    expect(await manager.removeAgentBinding(removed)).toEqual({ success: true })
    expect(bindings()).toEqual(rules.filter((kept) => kept !== removed))
  })

  it('writes nothing when the rule is already gone', async () => {
    const { manager, writes } = setup([all])
    expect(await manager.removeAgentBinding(person)).toEqual({ success: true })
    expect(writes()).toBe(0)
  })
})
