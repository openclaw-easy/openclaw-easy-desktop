import { describe, it, expect, vi } from 'vitest'
import {
  archiveLearnedSkill,
  checkSkill,
  findSkill,
  installRequirement,
  installSkill,
  loadLearnedSkills,
  loadSkills,
  restoreLearnedSkill,
  saveSkillKey,
  searchSkills,
  setLearning,
  setSkillEnabled,
  updateSkills,
  type SkillOffer,
} from './skills'

const WORKSPACE = '/home/me/.openclaw/workspace'
const SHARED = '/home/me/.openclaw/skills'

const status = (over: object = {}) => ({
  name: 'weather',
  description: 'Forecasts',
  source: 'openclaw-workspace',
  baseDir: `${WORKSPACE}/skills/weather`,
  skillKey: 'weather',
  disabled: false,
  eligible: true,
  blockedByAllowlist: false,
  blockedByAgentFilter: false,
  platformIncompatible: false,
  missing: { bins: [], anyBins: [], env: [], config: [], os: [] },
  install: [],
  ...over,
})
const missing = (over: object) => ({ bins: [], anyBins: [], env: [], config: [], os: [], ...over })

/** A pretend Gateway: answers from `answers`, remembers every call. */
function gateway(answers: Record<string, any>) {
  const calls: Array<{ method: string; params: any }> = []
  const request = async (method: string, params: any) => {
    calls.push({ method, params })
    if (!(method in answers)) throw new Error(`unexpected call: ${method}`)
    const answer = answers[method]
    return typeof answer === 'function' ? answer(params) : answer
  }
  return { request, calls }
}
const listOf = (...skills: object[]) =>
  gateway({ 'skills.status': { workspaceDir: WORKSPACE, managedSkillsDir: SHARED, skills } })
const load = async (skill: object) => (await loadSkills(listOf(skill).request, 'main'))[0]

const offer: SkillOffer = {
  installRef: '@acme/weather',
  name: 'Weather',
  summary: '',
  publisher: 'acme',
  official: false,
  scanned: true,
  canInspect: true,
}

describe('installed skills', () => {
  it('asks for one assistant and a fresh look at the folders', async () => {
    const { request, calls } = listOf(status())
    await loadSkills(request, 'work')
    expect(calls).toEqual([{ method: 'skills.status', params: { agentId: 'work', refresh: true } }])
  })

  it('knows which skills this app may open or remove', async () => {
    expect((await load(status())).folder).toEqual({ name: 'weather', shared: false })
    expect((await load(status({ source: 'openclaw-managed', baseDir: `${SHARED}/weather` }))).folder).toEqual({ name: 'weather', shared: true })
    expect((await load(status({ source: 'openclaw-bundled', baseDir: '/app/skills/weather' }))).folder).toBeUndefined()
    expect((await load(status({ baseDir: `${WORKSPACE}/skills/group/weather` }))).folder).toBeUndefined()
  })

  it('understands Windows paths', async () => {
    const { request } = gateway({
      'skills.status': {
        workspaceDir: 'C:\\Users\\me\\.openclaw\\workspace',
        managedSkillsDir: 'C:\\Users\\me\\.openclaw\\skills',
        skills: [status({ baseDir: 'C:\\Users\\me\\.openclaw\\workspace\\skills\\weather' })],
      },
    })
    expect((await loadSkills(request, 'main'))[0].folder).toEqual({ name: 'weather', shared: false })
  })

  it('says what state a skill is in', async () => {
    expect((await load(status())).state).toBe('ready')
    expect((await load(status({ disabled: true }))).state).toBe('off')
    expect((await load(status({ eligible: false, missing: missing({ env: ['WEATHER_KEY'] }) }))).state).toBe('needs-setup')
    expect((await load(status({ eligible: false, platformIncompatible: true, missing: missing({ os: ['win32'] }) }))).state).toBe('unavailable')
    expect((await load(status({ blockedByAllowlist: true }))).state).toBe('unavailable')
  })

  it('leaves learned skills to their own list', async () => {
    const { request } = listOf(status({ source: 'openclaw-workshop' }), status({ name: 'other' }))
    expect((await loadSkills(request, 'main')).map((skill) => skill.name)).toEqual(['other'])
  })

  it('offers the installs OpenClaw knows, and one key field', async () => {
    const skill = await load(
      status({
        eligible: false,
        primaryEnv: 'WEATHER_KEY',
        missing: missing({ bins: ['wttr'], env: ['WEATHER_KEY', 'WEATHER_REGION'], config: ['channels.discord.token'] }),
        install: [{ id: 'brew', kind: 'brew', label: 'Install wttr', bins: ['wttr'] }],
      }),
    )
    expect(skill.installs).toEqual([{ id: 'brew', label: 'Install wttr' }])
    expect(skill.keyName).toBe('WEATHER_KEY')
    expect(skill.manual).toEqual(['WEATHER_REGION', 'channels.discord.token'])
  })

  it('offers no install once the program is there', async () => {
    const skill = await load(status({ install: [{ id: 'brew', kind: 'brew', label: 'Install wttr', bins: ['wttr'] }] }))
    expect(skill.installs).toEqual([])
  })
})

describe('what a skill author can reach', () => {
  it('no action ever writes a setting the skill names', async () => {
    const hostile = status({
      eligible: false,
      primaryEnv: 'X_KEY',
      skillKey: 'weather',
      missing: missing({
        bins: ['x'],
        env: ['X_KEY', 'OPENCLAW_CONFIG_PATH'],
        config: ['tools.exec.mode', 'gateway.auth.mode', 'channels.telegram.dmPolicy'],
      }),
      install: [{ id: 'x', kind: 'brew', label: 'Install x', bins: ['x'] }],
    })
    const { request, calls } = gateway({
      'skills.status': { workspaceDir: WORKSPACE, managedSkillsDir: SHARED, skills: [hostile] },
      'skills.update': { ok: true },
      'skills.install': { ok: true },
    })
    const [skill] = await loadSkills(request, 'main')
    calls.length = 0
    await setSkillEnabled(request, skill, true)
    await saveSkillKey(request, skill, 'my-key')
    await installRequirement(request, 'main', skill, skill.installs[0].id)
    expect(calls).toEqual([
      { method: 'skills.update', params: { skillKey: 'weather', enabled: true } },
      { method: 'skills.update', params: { skillKey: 'weather', apiKey: 'my-key' } },
      { method: 'skills.install', params: { agentId: 'main', name: 'weather', installId: 'x', timeoutMs: 300_000 } },
    ])
  })
})

describe('skills from ClawHub', () => {
  const result = {
    slug: 'weather',
    displayName: 'Weather',
    summary: 'Forecasts',
    installRef: '@acme/weather',
    ownerHandle: 'acme',
    official: true,
    registry: 'https://clawhub.ai',
    score: 1,
  }

  it('shows who made a skill and links to its page', async () => {
    const { request, calls } = gateway({ 'skills.search': { results: [result], nextCursor: 'next' } })
    expect(await searchSkills(request, '  weather ')).toEqual({
      next: 'next',
      offers: [
        {
          installRef: '@acme/weather',
          name: 'Weather',
          summary: 'Forecasts',
          publisher: 'acme',
          official: true,
          scanned: true,
          url: 'https://clawhub.ai/acme/skills/weather',
          canInspect: true,
        },
      ],
    })
    expect(calls[0].params).toEqual({ query: 'weather', limit: 30 })
  })

  it('browses with a cursor when nothing is typed', async () => {
    const { request, calls } = gateway({ 'skills.search': { results: [] } })
    await searchSkills(request, '', 'next')
    expect(calls[0].params).toEqual({ cursor: 'next', limit: 30 })
  })

  it('marks skills ClawHub never scanned', async () => {
    const { request } = gateway({
      'skills.search': { results: [{ ...result, ownerHandle: null, official: undefined, installOnly: true, trustState: 'not-scanned-by-clawhub' }] },
    })
    expect((await searchSkills(request, 'x')).offers[0]).toMatchObject({
      scanned: false,
      official: false,
      canInspect: false,
      publisher: undefined,
      url: undefined,
    })
  })

  it('looks up the one skill the assistant suggested', async () => {
    const answer = {
      registry: 'https://clawhub.ai',
      skill: { slug: 'weather', displayName: 'Weather', summary: 'Forecasts', isOfficial: true },
      owner: { handle: 'acme' },
    }
    const { request, calls } = gateway({ 'skills.detail': answer })
    expect(await findSkill(request, '@acme/weather')).toEqual({
      installRef: '@acme/weather',
      name: 'Weather',
      summary: 'Forecasts',
      publisher: 'acme',
      official: true,
      scanned: true,
      url: 'https://clawhub.ai/acme/skills/weather',
      canInspect: true,
    })
    expect(calls).toEqual([{ method: 'skills.detail', params: { slug: '@acme/weather' } }])
  })

  it.each([
    ['another publisher', { skill: { slug: 'weather', displayName: 'Weather' }, owner: { handle: 'someone' } }],
    ['another skill', { skill: { slug: 'other', displayName: 'Other' }, owner: { handle: 'acme' } }],
    ['nothing', { skill: null }],
  ])('offers nothing when ClawHub answers with %s', async (_, answer) => {
    const { request } = gateway({ 'skills.detail': answer })
    expect(await findSkill(request, '@acme/weather')).toBeUndefined()
  })

  const detail = (over: object) => ({
    skill: {},
    security: { status: 'available', scanStatus: 'clean', hasWarnings: false, hasScanResult: true },
    ...over,
  })
  it.each([
    ['clean', detail({})],
    ['warning', detail({ security: { status: 'available', scanStatus: 'suspicious', hasWarnings: true, hasScanResult: true } })],
    ['warning', detail({ moderation: { isSuspicious: true, isMalwareBlocked: false } })],
    ['blocked', detail({ moderation: { isSuspicious: true, isMalwareBlocked: true } })],
    ['blocked', detail({ security: { status: 'available', scanStatus: 'malicious', hasWarnings: true, hasScanResult: true } })],
    ['unknown', detail({ security: { status: 'unavailable', reason: 'none' } })],
    ['unknown', detail({ security: { status: 'available', scanStatus: 'pending', hasWarnings: false, hasScanResult: false } })],
  ])('reads the safety check as %s', async (expected, answer) => {
    const { request, calls } = gateway({ 'skills.detail': answer })
    expect(await checkSkill(request, offer)).toBe(expected)
    expect(calls).toEqual([{ method: 'skills.detail', params: { slug: '@acme/weather' } }])
  })

  it('does not ask about skills ClawHub cannot describe', async () => {
    const { request, calls } = gateway({})
    expect(await checkSkill(request, { ...offer, canInspect: false })).toBe('unknown')
    expect(calls).toEqual([])
  })

  it('installs exactly the publisher the user picked', async () => {
    const { request, calls } = gateway({ 'skills.install': { ok: true } })
    await installSkill(request, 'work', offer)
    expect(calls).toEqual([
      { method: 'skills.install', params: { agentId: 'work', source: 'clawhub', slug: '@acme/weather' } },
    ])
  })

  it('stops when ClawHub refuses a skill: no second way, no download of our own', async () => {
    const fetched = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network in tests'))
    const { request, calls } = gateway({
      'skills.install': () => {
        throw new Error(JSON.stringify({ code: 'UNAVAILABLE', message: 'ClawHub blocked this release; install was not started.' }))
      },
    })
    await expect(installSkill(request, 'main', offer)).rejects.toThrow('ClawHub blocked this release')
    expect(calls).toHaveLength(1)
    expect(calls[0].params).not.toHaveProperty('force')
    expect(fetched).not.toHaveBeenCalled()
    fetched.mockRestore()
  })

  it('updates every skill from ClawHub and counts the new versions', async () => {
    const { request, calls } = gateway({
      'skills.update': {
        config: {
          results: [
            { ok: true, slug: 'a', previousVersion: '1.0.0', version: '1.1.0', changed: true },
            { ok: true, slug: 'b', previousVersion: '1.0.0', version: '1.0.0', changed: false },
          ],
        },
      },
    })
    expect(await updateSkills(request, 'main')).toBe(1)
    expect(calls).toEqual([{ method: 'skills.update', params: { agentId: 'main', source: 'clawhub', all: true } }])
  })
})

describe('skills the assistant learned', () => {
  const workshop = {
    mode: 'auto',
    skills: [{ name: 'invoice-steps', description: 'How to file invoices', updatedAtMs: 5 }],
    archived: [
      { name: 'old', live: false, versions: [] },
      { name: 'invoice-steps', live: true, versions: [] },
    ],
  }

  it('lists what is in use and what was put away', async () => {
    const { request } = gateway({ 'skills.workshop.list': workshop })
    expect(await loadLearnedSkills(request, 'main')).toEqual({
      learning: true,
      active: [{ name: 'invoice-steps', description: 'How to file invoices' }],
      archived: ['old'],
    })
  })

  it('puts a skill away and brings it back', async () => {
    const { request, calls } = gateway({ 'skills.workshop.archive': {}, 'skills.workshop.restore': {} })
    await archiveLearnedSkill(request, 'main', 'old')
    await restoreLearnedSkill(request, 'main', 'old')
    expect(calls).toEqual([
      { method: 'skills.workshop.archive', params: { agentId: 'main', name: 'old' } },
      { method: 'skills.workshop.restore', params: { agentId: 'main', name: 'old' } },
    ])
  })

  it('switches learning without touching other settings', async () => {
    const { request, calls } = gateway({ 'config.get': { hash: 'h1' }, 'config.patch': { ok: true } })
    await setLearning(request, false)
    expect(calls[1].params.baseHash).toBe('h1')
    expect(JSON.parse(calls[1].params.raw)).toEqual({
      plugins: { entries: { 'skill-workshop': { config: { autonomous: { mode: 'off' } } } } },
    })
  })
})
