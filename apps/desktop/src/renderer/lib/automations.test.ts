import { describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import {
  automationHealth,
  createParams,
  describeInstruction,
  describeSchedule,
  destinationValue,
  isProactiveCheck,
  loadDestinations,
  nameFor,
  newlyFailed,
  newForm,
  readForm,
  resultHealth,
  suggestionFor,
  updatePatch,
  type Automation,
  type AutomationForm,
  type Destination,
} from './automations'

const t = i18n.getFixedT('en')

// Shapes as returned by `cron.list` (packages/gateway-protocol/src/schema/cron.ts).
function job(overrides: Partial<Automation> = {}): Automation {
  return {
    id: 'job-1',
    name: 'Morning summary',
    enabled: true,
    configRevision: 'rev-1',
    createdAtMs: 1,
    schedule: { kind: 'cron', expr: '0 9 * * *' },
    sessionTarget: 'isolated',
    payload: { kind: 'agentTurn', message: 'Summarise my day' },
    delivery: { mode: 'announce', channel: 'telegram', to: '42' },
    state: {},
    ...overrides,
  }
}

const anna: Destination = {
  value: 'ref-anna', channel: 'telegram', channelLabel: 'Telegram', label: 'Anna', to: '42', accountId: 'default',
}
const here = { value: 'here' } as const

function filled(overrides: Partial<AutomationForm> = {}): AutomationForm {
  return { ...newForm(), message: 'Summarise my day', destination: 'ref-anna', ...overrides }
}

const now = new Date(2027, 0, 1, 12, 0).getTime()

describe('one-time automations', () => {
  it('run at the hour on the clock of this computer', () => {
    const form = filled({ repeat: 'once', date: '2027-01-05', time: '09:00' })
    const result = createParams(form, [anna], now)
    expect(result).toMatchObject({ params: { schedule: { kind: 'at', at: '2027-01-05T08:00:00.000Z' } } })
  })

  it('follow summer time', () => {
    const form = filled({ repeat: 'once', date: '2027-07-05', time: '09:00' })
    expect(createParams(form, [anna], now)).toMatchObject({
      params: { schedule: { at: '2027-07-05T07:00:00.000Z' } },
    })
  })

  it('refuse a time that has passed and a missing date', () => {
    expect(createParams(filled({ repeat: 'once', date: '2026-12-31', time: '09:00' }), [anna], now)).toEqual({ error: 'past' })
    expect(createParams(filled({ repeat: 'once', date: '', time: '09:00' }), [anna], now)).toEqual({ error: 'time' })
  })

  it('show saved times as they will really run, also those saved without a time zone', () => {
    expect(readForm(job({ schedule: { kind: 'at', at: '2027-01-05T08:00:00.000Z' } }))).toMatchObject({
      repeat: 'once', date: '2027-01-05', time: '09:00',
    })
    expect(readForm(job({ schedule: { kind: 'at', at: '2027-01-05T09:00:00' } }))).toMatchObject({
      repeat: 'once', date: '2027-01-05', time: '10:00',
    })
  })

  it('do not move when something else is edited', () => {
    const saved = job({ schedule: { kind: 'at', at: '2027-01-05T09:00:30' } })
    const result = updatePatch(saved, { ...readForm(saved), name: 'Dentist' }, [anna], now)
    expect(result).toEqual({ patch: { name: 'Dentist' } })
  })

  it('can be edited after they ran without choosing a new time, and run again with one', () => {
    const done = job({
      enabled: false,
      schedule: { kind: 'at', at: '2026-12-20T08:00:00.000Z' },
      state: { oneShotEnded: true, lastRunStatus: 'ok' },
    })
    expect(updatePatch(done, { ...readForm(done), name: 'Dentist' }, [anna], now)).toEqual({ patch: { name: 'Dentist' } })
    expect(updatePatch(done, { ...readForm(done), date: '2027-01-05' }, [anna], now)).toMatchObject({
      patch: { enabled: true, schedule: { kind: 'at', at: '2027-01-05T08:00:00.000Z' } },
    })
  })

  it('stay in the list when the result is only shown there', () => {
    const once = { repeat: 'once', date: '2027-01-05', time: '09:00' } as const
    expect(createParams(filled({ ...once, destination: 'here' }), [here], now)).toMatchObject({ params: { deleteAfterRun: false } })
    expect(createParams(filled(once), [anna], now)).toMatchObject({ params: { deleteAfterRun: true } })
  })
})

describe('schedules', () => {
  it.each([
    [{ repeat: 'minutes', every: 15 }, { kind: 'every', everyMs: 900_000 }],
    [{ repeat: 'hours', every: 2 }, { kind: 'every', everyMs: 7_200_000 }],
    [{ repeat: 'daily', time: '18:30' }, { kind: 'cron', expr: '30 18 * * *' }],
    [{ repeat: 'weekdays', time: '09:00' }, { kind: 'cron', expr: '0 9 * * 1-5' }],
    [{ repeat: 'weekly', time: '09:00', weekday: 1 }, { kind: 'cron', expr: '0 9 * * 1' }],
    [{ repeat: 'monthly', time: '09:00', monthDay: 15 }, { kind: 'cron', expr: '0 9 15 * *' }],
    [{ repeat: 'custom', expr: ' 0 9 1 1 * ' }, { kind: 'cron', expr: '0 9 1 1 *' }],
  ] as Array<[Partial<AutomationForm>, Automation['schedule']]>)('%o becomes %o and back', (fields, schedule) => {
    expect(createParams(filled(fields), [anna], now)).toMatchObject({ params: { schedule } })
    const { expr: _expr, ...rest } = fields
    expect(readForm(job({ schedule }))).toMatchObject(rest)
  })

  it('refuse an empty or impossible interval, time or custom schedule', () => {
    for (const bad of [
      { repeat: 'minutes', every: 0 },
      { repeat: 'hours', every: Number.NaN },
      { repeat: 'daily', time: '' },
      { repeat: 'custom', expr: 'every day' },
    ] as Array<Partial<AutomationForm>>) {
      expect(createParams(filled(bad), [anna], now)).toEqual({ error: 'time' })
    }
  })

  it('keep the time zone and the rhythm of an automation when its time changes', () => {
    const tokyo = job({ schedule: { kind: 'cron', expr: '0 9 * * *', tz: 'Asia/Tokyo' } })
    expect(updatePatch(tokyo, { ...readForm(tokyo), time: '10:00' }, [anna], now)).toEqual({
      patch: { schedule: { kind: 'cron', expr: '0 10 * * *', tz: 'Asia/Tokyo' } },
    })
    const hourly = job({ schedule: { kind: 'every', everyMs: 3_600_000, anchorMs: 5 } })
    expect(updatePatch(hourly, { ...readForm(hourly), every: 2 }, [anna], now)).toEqual({
      patch: { schedule: { kind: 'every', everyMs: 7_200_000, anchorMs: 5 } },
    })
  })

  it('leave alone what the form cannot express', () => {
    const watching = job({ schedule: { kind: 'on-exit', command: 'make' } })
    expect(readForm(watching).repeat).toBe('keep')
    expect(updatePatch(watching, { ...readForm(watching), message: 'Tell me' }, [anna], now)).toEqual({
      patch: { payload: { kind: 'agentTurn', message: 'Tell me' } },
    })
    expect(readForm(job({ schedule: { kind: 'every', everyMs: 90_500 } })).repeat).toBe('keep')
  })

  it('are described in words', () => {
    const text = (schedule: Automation['schedule'], lang = 'en') => describeSchedule(schedule, i18n.getFixedT(lang), lang)
    expect(text({ kind: 'every', everyMs: 3_600_000 })).toBe('Every hour')
    expect(text({ kind: 'every', everyMs: 1_800_000 })).toBe('Every 30 minutes')
    expect(text({ kind: 'every', everyMs: 172_800_000 })).toBe('Every 2 days')
    expect(text({ kind: 'every', everyMs: 3_600_000 }, 'de')).toBe('Jede Stunde')
    expect(text({ kind: 'cron', expr: '30 8 * * *' })).toMatch(/^Every day, 0?8:30/)
    expect(text({ kind: 'cron', expr: '0 9 * * 1-5' }, 'de')).toMatch(/^Montag bis Freitag, 0?9:00/)
    expect(text({ kind: 'cron', expr: '0 9 * * 1' })).toMatch(/9:00.*Monday/)
    expect(text({ kind: 'cron', expr: '0 9 * * 1' }, 'de')).toMatch(/9:00.*Montag/)
    expect(text({ kind: 'cron', expr: '0 9 * * *', tz: 'Asia/Tokyo' })).toContain('Asia/Tokyo')
    expect(text({ kind: 'cron', expr: 'nonsense' })).toBe('nonsense')
    expect(text({ kind: 'at', at: '2027-01-05T08:00:00.000Z' })).toMatch(/Jan.*5.*9:00/)
    expect(text({ kind: 'on-exit', command: 'make' })).toBe('When something happens')
  })
})

describe('where the result goes', () => {
  it('has to be chosen', () => {
    expect(createParams(filled({ destination: '' }), [anna], now)).toEqual({ error: 'destination' })
    expect(createParams(filled({ message: '  ' }), [anna], now)).toEqual({ error: 'message' })
  })

  it('is one exact chat, and a failed delivery counts as a failure', () => {
    const result = createParams(filled(), [{ ...anna, threadId: '7' }], now)
    expect(result).toMatchObject({
      params: { delivery: { mode: 'announce', channel: 'telegram', to: '42', accountId: 'default', threadId: '7' } },
    })
    expect(JSON.stringify(result)).not.toContain('bestEffort')
  })

  it('can be you, or only this page', () => {
    expect(createParams(filled({ destination: 'owner' }), [{ value: 'owner' }], now)).toMatchObject({
      params: { delivery: { mode: 'announce', target: 'owner' } },
    })
    expect(createParams(filled({ destination: 'here' }), [here], now)).toMatchObject({ params: { delivery: { mode: 'none' } } })
  })

  it('is recognised when editing, and kept when it is not in the list', () => {
    expect(destinationValue(job(), [anna])).toBe('ref-anna')
    expect(destinationValue(job({ delivery: { mode: 'none' } }), [here])).toBe('here')
    expect(destinationValue(job({ delivery: { mode: 'announce', target: 'owner' } }), [{ value: 'owner' }])).toBe('owner')
    expect(destinationValue(job({ delivery: { mode: 'announce', channel: 'slack', to: 'C1' } }), [anna])).toBe('current')
    const slack = job({ delivery: { mode: 'announce', channel: 'slack', to: 'C1' } })
    expect(updatePatch(slack, { ...readForm(slack), destination: 'current', name: 'New' }, [anna], now)).toEqual({ patch: { name: 'New' } })
  })

  it('must be chosen for automations that never had one', () => {
    for (const delivery of [undefined, { mode: 'announce' as const }, { mode: 'announce' as const, channel: 'last' }]) {
      expect(destinationValue(job({ delivery }), [anna])).toBe('')
    }
  })

  it('stays the chat an automation was made in', () => {
    const madeInChat = job({ delivery: { mode: 'announce' }, sessionKey: 'agent:main:main' })
    expect(updatePatch(madeInChat, { ...readForm(madeInChat), name: 'New' }, [anna], now)).toEqual({ patch: { name: 'New' } })
    expect(destinationValue(job({ delivery: undefined, sessionTarget: 'main' }), [anna])).toBe('current')
  })

  it('replaces every part of the old one when changed', () => {
    const old = job({ delivery: { mode: 'announce', channel: 'slack', to: 'C1', threadId: '9', bestEffort: true } })
    expect(updatePatch(old, { ...readForm(old), destination: 'ref-anna' }, [anna], now)).toEqual({
      patch: {
        delivery: {
          mode: 'announce', target: null, channel: 'telegram', to: '42', accountId: 'default', threadId: null, bestEffort: false,
        },
      },
    })
    expect(updatePatch(old, { ...readForm(old), destination: 'here' }, [here], now)).toEqual({
      patch: { delivery: { mode: 'none', target: null, channel: null, to: null, accountId: null, threadId: null, bestEffort: false } },
    })
  })

  it('lists chats of connected chat apps only', async () => {
    const chat = (channel: string, target: string, label?: string) => ({
      conversationRef: `${channel}-${target}`, channel, accountId: 'default', kind: 'direct', target, label, firstSeenAt: 1, lastSeenAt: 1,
    })
    const request = vi.fn(async (method: string, params: Record<string, unknown>): Promise<any> => {
      if (method === 'channels.status') {
        return {
          channelLabels: { telegram: 'Telegram', slack: 'Slack', discord: 'Discord' },
          channelAccounts: {
            telegram: [{ accountId: 'default', configured: true, enabled: true }],
            slack: [{ accountId: 'default', configured: false }],
            discord: [{ accountId: 'default', configured: true }],
          },
        }
      }
      if (method === 'channels.pairing.list') return { commandOwnerConfigured: true, requests: [] }
      if (params.channel === 'telegram') return { conversations: [chat('telegram', '42', 'Anna'), chat('telegram', '43')] }
      throw new Error('directory unavailable')
    })
    expect(await loadDestinations(request, 'main')).toEqual({
      connected: ['Telegram', 'Discord'],
      destinations: [
        { value: 'owner' },
        { value: 'telegram-42', channel: 'telegram', channelLabel: 'Telegram', label: 'Anna', to: '42', accountId: 'default' },
        { value: 'telegram-43', channel: 'telegram', channelLabel: 'Telegram', label: '43', to: '43', accountId: 'default' },
        { value: 'here' },
      ],
    })
    expect(request).not.toHaveBeenCalledWith('conversations.list', expect.objectContaining({ channel: 'slack' }))
  })

  it('does not offer "me" while nobody is set as the owner', async () => {
    const request = vi.fn(async (method: string): Promise<any> => {
      if (method === 'channels.status') return { channelLabels: {}, channelAccounts: {} }
      if (method === 'channels.pairing.list') return { commandOwnerConfigured: false }
      return { conversations: [] }
    })
    expect(await loadDestinations(request, 'main')).toEqual({ connected: [], destinations: [{ value: 'here' }] })
  })
})

describe('instructions', () => {
  it('show what each kind of automation does', () => {
    expect(describeInstruction({ kind: 'agentTurn', message: 'Summarise my day' })).toBe('Summarise my day')
    expect(describeInstruction({ kind: 'systemEvent', text: 'Check the oven' })).toBe('Check the oven')
    expect(describeInstruction({ kind: 'command', argv: ['df', '-h'] })).toBe('df -h')
    expect(describeInstruction({ kind: 'script', script: 'return 1' })).toBe('return 1')
    expect(describeInstruction({ kind: 'something-new' })).toBe('')
  })

  it('give the automation a name when none is entered', () => {
    expect(nameFor(' Dentist ', 'Remind me')).toBe('Dentist')
    expect(nameFor('', 'Remind me\nto call the dentist')).toBe('Remind me to call the dentist')
    expect(nameFor('', 'word '.repeat(30)).length).toBeLessThanOrEqual(41)
  })

  it('recognise the built-in check, also after someone renamed or rescheduled other automations', () => {
    const builtIn = job({
      name: 'Proactive check (main)',
      payload: { kind: 'agentTurn', message: 'Review your automation scratch…', skipIfScratchEmpty: true },
      delivery: { mode: 'announce', target: 'owner' },
    })
    expect(isProactiveCheck(builtIn)).toBe(true)
    expect(isProactiveCheck(job({ name: 'Proactive check (main)' }))).toBe(false)
    expect(isProactiveCheck(job())).toBe(false)
  })
})

describe('state of an automation', () => {
  it('tells a lost result from a good run', () => {
    expect(automationHealth(job({ state: { lastRunStatus: 'ok', lastDeliveryStatus: 'delivered' } }))).toEqual({ kind: 'ok' })
    expect(
      automationHealth(job({ state: { lastRunStatus: 'ok', lastDeliveryStatus: 'not-delivered', lastDeliveryError: 'chat not found' } })),
    ).toEqual({ kind: 'undelivered', detail: 'chat not found' })
  })

  it('does not complain when the assistant had nothing to say', () => {
    expect(
      automationHealth(job({ state: { lastRunStatus: 'ok', lastDeliveryStatus: 'not-delivered', deliverySuppressionReason: 'silent' } })),
    ).toEqual({ kind: 'ok' })
    expect(resultHealth({ status: 'ok', deliveryStatus: 'not-delivered', deliverySuppressionReason: 'empty' })).toEqual({ kind: 'ok' })
  })

  it('reports failures, skipped runs, runs in progress and automations turned off after failures', () => {
    expect(automationHealth(job({ state: { lastRunStatus: 'error', lastError: 'no credit' } }))).toEqual({ kind: 'failed', detail: 'no credit' })
    expect(automationHealth(job({ state: { lastStatus: 'error', lastError: 'old field' } }))).toEqual({ kind: 'failed', detail: 'old field' })
    expect(automationHealth(job({ state: { lastRunStatus: 'skipped' } }))).toEqual({ kind: 'skipped' })
    expect(automationHealth(job({ state: { runningAtMs: 5, lastRunStatus: 'error' } }))).toEqual({ kind: 'running' })
    expect(
      automationHealth(job({ enabled: false, state: { lastRunStatus: 'error', lastError: 'x', autoDisabled: { reason: 'consecutive-failures', atMs: 1, consecutiveErrors: 10 } } })),
    ).toEqual({ kind: 'stopped', detail: 'x' })
    expect(automationHealth(job())).toEqual({ kind: 'new' })
  })
})

describe('failure messages', () => {
  const finished = (fields: Record<string, unknown>) => ({
    jobId: 'job-1', action: 'finished', status: 'ok', job: { id: 'job-1', name: 'Morning summary' }, ...fields,
  })

  it('appear once per row of failures', () => {
    const failing = new Set<string>()
    expect(newlyFailed(finished({ status: 'error' }), failing)).toEqual({ name: 'Morning summary', kind: 'failed' })
    expect(newlyFailed(finished({ status: 'error' }), failing)).toBeNull()
    expect(newlyFailed(finished({ deliveryStatus: 'delivered' }), failing)).toBeNull()
    expect(newlyFailed(finished({ deliveryStatus: 'not-delivered' }), failing)).toEqual({ name: 'Morning summary', kind: 'undelivered' })
  })

  it('ignore starts, quiet results and events without an automation', () => {
    const failing = new Set<string>()
    expect(newlyFailed(finished({ action: 'started' }), failing)).toBeNull()
    expect(newlyFailed(finished({ deliveryStatus: 'not-delivered', deliverySuppressionReason: 'silent' }), failing)).toBeNull()
    expect(newlyFailed(finished({ status: 'error', job: undefined }), failing)).toEqual({ name: '', kind: 'failed' })
    expect(newlyFailed(undefined, failing)).toBeNull()
  })
})

describe('better instructions from the assistant', () => {
  const offer = { kind: 'prompt', message: 'Summarise my day in five lines', reason: 'The summaries were too long.' }
  const reviewed = (review: object, rest: Partial<Automation> = {}) =>
    suggestionFor(job({ state: { review: { configRevision: 'rev-1', offer, ...review } }, ...rest }))

  it('are shown with the reason', () => {
    expect(reviewed({})).toEqual({ message: offer.message, reason: offer.reason })
  })

  it('are not shown when they do not apply', () => {
    expect(suggestionFor(job())).toBeNull()
    expect(reviewed({ offer: undefined })).toBeNull()
    expect(reviewed({ configRevision: 'rev-0' })).toBeNull()
    expect(reviewed({}, { canManage: false })).toBeNull()
    expect(reviewed({ offer: { kind: 'script', script: 'return {}', reason: 'Always the same steps.' } })).toBeNull()
  })
})
