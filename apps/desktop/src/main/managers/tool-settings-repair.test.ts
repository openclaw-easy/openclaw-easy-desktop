import { describe, it, expect } from 'vitest'
import { repairAppToolSettings } from './tool-settings-repair'

const GENERATED = [
  'web_fetch', 'group:runtime', 'group:fs', 'group:sessions', 'group:ui',
  'group:automation', 'group:messaging', 'nodes', 'image', 'agents_list',
]

function repaired(config: any) {
  const first = repairAppToolSettings(config)
  const again = repairAppToolSettings(config)
  expect(again).toEqual({ changed: false, warnings: [] })
  return { config, changed: first.changed }
}

describe('repairAppToolSettings', () => {
  it.each([null, undefined, 'x', [], {}, { tools: null, agents: { entries: null } }])(
    'leaves a config without tool settings alone: %j',
    (config) => {
      const before = structuredClone(config)
      expect(repairAppToolSettings(config)).toEqual({ changed: false, warnings: [] })
      expect(config).toEqual(before)
    },
  )

  describe('tool list written on the first launch', () => {
    it.each([
      ['as written', GENERATED],
      ['after doctor renamed "image"', GENERATED.map((t) => (t === 'image' ? 'view_image' : t))],
      ['in another order', [...GENERATED].reverse()],
    ])('is removed from every assistant %s', (_label, allow) => {
      const { config } = repaired({
        agents: { entries: { main: { default: true, tools: { allow: [...allow] } }, work: { tools: { allow: [...allow] } } } },
      })
      expect(config.agents.entries).toEqual({ main: { default: true }, work: {} })
    })

    it('is removed from a roster that is not migrated yet', () => {
      const { config } = repaired({ agents: { list: [{ id: 'main', tools: { allow: [...GENERATED] } }] } })
      expect(config.agents.entries.main).toEqual({})
    })

    it('keeps the other tool settings of that assistant', () => {
      const { config } = repaired({
        agents: { entries: { main: { tools: { allow: [...GENERATED], deny: ['browser'], exec: { mode: 'ask' } } } } },
      })
      expect(config.agents.entries.main.tools).toEqual({ deny: ['browser'], exec: { mode: 'ask' } })
    })

    it.each([
      ['one tool added', [...GENERATED, 'web_search']],
      ['one tool removed', GENERATED.slice(1)],
      ['a different list', ['group:fs']],
      ['an empty list', []],
    ])('keeps a list the user chose: %s', (_label, allow) => {
      const source = { agents: { entries: { main: { tools: { allow } } } } }
      const { config, changed } = repaired(structuredClone(source))
      expect(changed).toBe(false)
      expect(config).toEqual(source)
    })
  })

  describe('lists written by the old presets', () => {
    it('gives "Assistant" its files and commands back', () => {
      const { config } = repaired({ tools: { profile: 'coding', allow: ['group:web'], deny: [] } })
      expect(config.tools).toEqual({ profile: 'coding', deny: [] })
    })

    it('gives "Power User" every tool back', () => {
      const { config } = repaired({ tools: { profile: 'full', allow: ['exec', 'group:web'] } })
      expect(config.tools).toEqual({ profile: 'full' })
    })

    it('makes "Chatbot" add web and memory search instead of removing everything else', () => {
      const { config } = repaired({ tools: { profile: 'messaging', allow: ['group:web', 'memory_search'] } })
      expect(config.tools).toEqual({ profile: 'messaging', alsoAllow: ['group:web', 'memory_search'] })
    })

    it.each([
      [{ allow: ['group:web'] }],
      [{ profile: 'full', allow: ['group:web'] }],
      [{ profile: 'coding', allow: ['group:web', 'group:fs'] }],
      [{ profile: 'minimal', allow: [] }],
    ])('keeps any other combination: %j', (tools) => {
      const { config, changed } = repaired({ tools: structuredClone(tools) })
      expect(changed).toBe(false)
      expect(config.tools).toEqual(tools)
    })
  })

  describe('shell command in chat that the app switched on', () => {
    it('is switched off together with the setting written next to it', () => {
      const { config } = repaired({ commands: { bash: true, native: 'auto' }, tools: { elevated: { enabled: true } } })
      expect(config).toEqual({ commands: { native: 'auto' }, tools: {} })
    })

    it('keeps "sensitive operations" off when the user turned it off', () => {
      const { config } = repaired({ commands: { bash: true }, tools: { elevated: { enabled: false } } })
      expect(config).toEqual({ commands: {}, tools: { elevated: { enabled: false } } })
    })

    it('stays when the user listed who may use it', () => {
      const source = {
        commands: { bash: true },
        tools: { elevated: { enabled: true, allowFrom: { telegram: ['12345'] } } },
      }
      const { config, changed } = repaired(structuredClone(source))
      expect(changed).toBe(false)
      expect(config).toEqual(source)
    })

    it('stays when the app did not write it', () => {
      const { config, changed } = repaired({ commands: { bash: true } })
      expect(changed).toBe(false)
      expect(config.commands.bash).toBe(true)
    })
  })

  describe('commands sent to a sandbox that does not exist', () => {
    it.each([
      [{ host: 'sandbox', security: 'allowlist' }],
      [{ host: 'sandbox', security: 'deny' }],
      [{ host: 'sandbox' }],
    ])('says what already happened, that no command runs: %j', (exec) => {
      const { config } = repaired({
        agents: { entries: { main: { tools: { exec: { ...exec } } } } },
        tools: { exec: { ...exec } },
      })
      expect(config.tools.exec).toEqual({ mode: 'deny' })
      expect(config.agents.entries.main.tools.exec).toEqual({ mode: 'deny' })
    })

    it.each([
      [{ defaults: { sandbox: { mode: 'non-main' } } }],
      [{ entries: { work: { sandbox: { mode: 'all' } } } }],
    ])('is left alone when a sandbox is set up: %j', (agents) => {
      const { config, changed } = repaired({ agents, tools: { exec: { host: 'sandbox', security: 'allowlist' } } })
      expect(changed).toBe(false)
      expect(config.tools.exec).toEqual({ host: 'sandbox', security: 'allowlist' })
    })

    it('is left alone when it is not what the app wrote', () => {
      const exec = { host: 'sandbox', security: 'allowlist', ask: 'on-miss' }
      const { changed } = repaired({ tools: { exec } })
      expect(changed).toBe(false)
    })

    it('is left alone when one assistant runs commands elsewhere', () => {
      const { changed } = repaired({
        agents: { entries: { main: { tools: { exec: { host: 'gateway' } } } } },
        tools: { exec: { host: 'sandbox' } },
      })
      expect(changed).toBe(false)
    })
  })

  it('drops the older settings the Gateway refuses next to a command mode', () => {
    const { config } = repaired({
      agents: { entries: { main: { tools: { exec: { mode: 'ask', ask: 'off' } } } } },
      tools: { exec: { mode: 'ask', security: 'full', host: 'gateway' } },
    })
    expect(config.tools.exec).toEqual({ mode: 'ask', host: 'gateway' })
    expect(config.agents.entries.main.tools.exec).toEqual({ mode: 'ask' })
  })
})
