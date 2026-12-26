import { describe, it, expect } from 'vitest'
import {
  APP_APPROVED_COMMANDS,
  clearOldApprovals,
  commandModePatch,
  readCommandPermission,
  setInitialCommandMode,
  type CommandMode,
} from './commandPermission'

const roster = (entries: Record<string, any>) => ({ entries })
const appList = () => APP_APPROVED_COMMANDS.map((pattern, i) => ({ id: `app-${i}`, pattern }))

/** What the old Tools page saved, after the Gateway imported it. */
const appApprovals = (security: string) => ({
  version: 1,
  socket: { path: '/tmp/x.sock' },
  defaults: { security, ask: 'off', autoAllowSkills: true },
  agents: {
    main: { security, ask: 'off', autoAllowSkills: true, allowlist: appList() },
    '*': { security, ask: 'off', autoAllowSkills: true, allowlist: appList() },
  },
})

describe('readCommandPermission', () => {
  it.each([[undefined, undefined], [{}, {}], [{ tools: {} }, { version: 1, agents: {} }]])(
    'says commands run without asking when nothing was ever set',
    (config, approvals) => {
      expect(readCommandPermission(config, approvals)).toMatchObject({ state: 'full', perAgent: { main: 'full' } })
    },
  )

  it.each([
    [{ mode: 'deny' }, 'deny'],
    [{ mode: 'allowlist' }, 'allowlist'],
    [{ mode: 'ask' }, 'ask'],
    [{ mode: 'auto' }, 'auto'],
    [{ mode: 'full' }, 'full'],
    [{ security: 'deny' }, 'deny'],
    [{ security: 'allowlist' }, 'allowlist'],
    [{ security: 'allowlist', ask: 'on-miss' }, 'ask'],
    [{ security: 'full', ask: 'always' }, 'askAlways'],
    [{ ask: 'always' }, 'askAlways'],
    [{ security: 'full', ask: 'on-miss' }, 'full'],
    [{ host: 'gateway' }, 'full'],
  ])('reads %j as "%s"', (exec, state) => {
    expect(readCommandPermission({ tools: { exec } }, {}).state).toBe(state)
  })

  it('lets the stricter of the settings and the saved approvals win', () => {
    const full = { tools: { exec: { mode: 'full' } } }
    expect(readCommandPermission(full, appApprovals('deny')).state).toBe('deny')
    expect(readCommandPermission(full, appApprovals('allowlist')).state).toBe('allowlist')
    expect(readCommandPermission({ tools: { exec: { mode: 'deny' } } }, appApprovals('full')).state).toBe('deny')
    expect(readCommandPermission({ tools: { exec: { mode: 'auto' } } }, { defaults: { ask: 'always' } }).state).toBe('askAlways')
  })

  it('prefers the approvals of the assistant, then "*", then the defaults', () => {
    const approvals = {
      defaults: { security: 'deny' },
      agents: { '*': { security: 'allowlist' }, work: { security: 'full' } },
    }
    const config = { agents: roster({ main: {}, work: {} }) }
    expect(readCommandPermission(config, approvals)).toMatchObject({
      state: 'mixed',
      perAgent: { main: 'allowlist', work: 'full' },
    })
  })

  it('reports different settings per assistant instead of picking one', () => {
    const config = {
      agents: roster({ main: {}, work: { tools: { exec: { mode: 'deny' } } } }),
      tools: { exec: { mode: 'ask' } },
    }
    expect(readCommandPermission(config, {})).toMatchObject({ state: 'mixed', perAgent: { main: 'ask', work: 'deny' } })
  })

  it('completes a partial assistant setting from the general one', () => {
    const config = {
      agents: roster({ main: { tools: { exec: { security: 'allowlist' } } } }),
      tools: { exec: { mode: 'ask' } },
    }
    expect(readCommandPermission(config, {}).state).toBe('ask')
  })

  it('says no command runs when commands go to a sandbox that is not set up', () => {
    const tools = { exec: { host: 'sandbox', security: 'full' } }
    expect(readCommandPermission({ tools }, {}).state).toBe('deny')
    expect(readCommandPermission({ tools, agents: { defaults: { sandbox: { mode: 'all' } } } }, {}).state).toBe('full')
  })

  it('notes when commands run on another device', () => {
    expect(readCommandPermission({ tools: { exec: { host: 'node' } } }, {}).otherDevice).toBe(true)
    expect(readCommandPermission({}, {}).otherDevice).toBe(false)
  })

  it.each([
    [{ profile: 'minimal' }, true],
    [{ profile: 'messaging', alsoAllow: ['group:web'] }, true],
    [{ profile: 'messaging', alsoAllow: ['exec'] }, false],
    [{ profile: 'coding' }, false],
    [{ allow: ['group:web'] }, true],
    [{ allow: ['group:runtime'] }, false],
    [{ allow: [] }, false],
    [{ deny: ['exec'] }, true],
    [{ deny: ['browser'] }, false],
  ])('says no command runs when the assistant has no command tool: %j', (tools, blocked) => {
    expect(readCommandPermission({ tools }, {})).toMatchObject({
      state: blocked ? 'deny' : 'full',
      blockedByTools: blocked,
    })
  })

  it('separates commands people approved from the list the app added', () => {
    const approvals: any = appApprovals('allowlist')
    approvals.agents.main.allowlist.push({ id: 'mine', pattern: '/opt/homebrew/bin/gh', source: 'allow-always' })
    expect(readCommandPermission({}, approvals)).toMatchObject({ approvedCount: 1, appListActive: true })
    expect(readCommandPermission({}, { agents: { main: { allowlist: [{ pattern: 'git' }, { pattern: 'git' }] } } })).toMatchObject({
      approvedCount: 1,
      appListActive: false,
    })
  })
})

describe('commandModePatch', () => {
  it('sets one mode and removes everything that would override it', () => {
    const config = {
      agents: roster({ main: { tools: { exec: { host: 'sandbox', security: 'deny', node: 'x' } } }, work: { model: {} } }),
      tools: { exec: { host: 'gateway', security: 'full', ask: 'off', timeoutSeconds: 5 } },
    }
    expect(commandModePatch(config, 'ask')).toEqual({
      tools: { exec: { mode: 'ask', host: null, security: null, ask: null } },
      agents: { entries: { main: { tools: { exec: { host: null, security: null } } } } },
    })
  })

  it('changes nothing else on a config without command settings', () => {
    expect(commandModePatch({}, 'deny')).toEqual({ tools: { exec: { mode: 'deny' } } })
  })
})

describe('clearOldApprovals', () => {
  it.each(['deny', 'allowlist', 'full'])('makes every choice apply after the old page saved "%s"', (security) => {
    const file = clearOldApprovals(appApprovals(security))
    for (const mode of ['ask', 'allowlist', 'full', 'deny'] as CommandMode[]) {
      const state = readCommandPermission({ tools: { exec: { mode } } }, file)
      expect(state).toMatchObject({ state: mode, approvedCount: 0, appListActive: false })
    }
    expect(clearOldApprovals(file)).toBeNull()
  })

  it('keeps what people approved themselves and the other host settings', () => {
    const mine = { id: 'a', pattern: 'git', source: 'allow-always', argPattern: '^push$' }
    const file = clearOldApprovals({
      version: 1,
      defaults: { security: 'deny', askFallback: 'deny', allowAlways: false, autoAllowSkills: true },
      agents: {
        main: { ask: 'always', allowlist: [...appList(), mine], mcpTools: [{ server: 's', tool: 't' }] },
        work: { autoAllowSkills: true, allowlist: [{ id: 'b', pattern: 'ls' }] },
      },
    })
    expect(file).toEqual({
      version: 1,
      defaults: { askFallback: 'deny', allowAlways: false },
      agents: {
        main: { allowlist: [mine], mcpTools: [{ server: 's', tool: 't' }] },
        work: { autoAllowSkills: true, allowlist: [{ id: 'b', pattern: 'ls' }] },
      },
    })
  })

  it.each([undefined, null, {}, { version: 1, agents: {} }, { version: 1, defaults: { askFallback: 'deny' } }])(
    'has nothing to do for %j',
    (file) => expect(clearOldApprovals(file)).toBeNull(),
  )
})

describe('setInitialCommandMode', () => {
  it('sets the mode on a config that has no command settings', () => {
    const config: any = { agents: roster({ main: {} }), tools: { web: {} } }
    expect(setInitialCommandMode(config, 'ask')).toBe(true)
    expect(config.tools).toEqual({ web: {}, exec: { mode: 'ask' } })
    expect(setInitialCommandMode(config, 'full')).toBe(false)
    expect(config.tools.exec.mode).toBe('ask')
  })

  it.each([
    [{ tools: { exec: { security: 'full' } } }],
    [{ tools: { exec: { ask: 'off' } } }],
    [{ agents: roster({ main: { tools: { exec: { mode: 'full' } } } }) }],
  ])('never changes a choice that was made: %j', (config) => {
    const before = structuredClone(config)
    expect(setInitialCommandMode(config, 'ask')).toBe(false)
    expect(config).toEqual(before)
  })

  it('keeps unrelated command settings', () => {
    const config: any = { tools: { exec: { timeoutSeconds: 5 } } }
    expect(setInitialCommandMode(config, 'ask')).toBe(true)
    expect(config.tools.exec).toEqual({ timeoutSeconds: 5, mode: 'ask' })
  })
})
