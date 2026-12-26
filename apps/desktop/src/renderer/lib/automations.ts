import type { TFunction } from 'i18next'
import cronstrue from 'cronstrue/i18n'
import type { GatewayRequest } from '../stores/gatewayStore'

// The parts of upstream's automation protocol this app shows or changes
// (packages/gateway-protocol/src/schema/cron.ts). Other kinds exist and more
// may come, so every reader has to accept unknown ones.
export interface AutomationSchedule {
  kind: string
  at?: string
  everyMs?: number
  expr?: string
  tz?: string
  [key: string]: unknown
}

export interface AutomationPayload {
  kind: string
  message?: string
  text?: string
  argv?: string[]
  script?: string
  skipIfScratchEmpty?: boolean
}

export interface AutomationDelivery {
  mode: 'none' | 'announce' | 'webhook'
  target?: 'owner'
  channel?: string
  to?: string
  accountId?: string
  threadId?: string | number
  bestEffort?: boolean
}

type RunStatus = 'ok' | 'error' | 'skipped'
type DeliveryStatus = 'delivered' | 'not-delivered' | 'unknown' | 'not-requested'

export interface Automation {
  id: string
  name: string
  displayName?: string
  enabled: boolean
  agentId?: string
  canManage?: boolean
  configRevision?: string
  createdAtMs: number
  schedule: AutomationSchedule
  sessionTarget: string
  sessionKey?: string
  payload: AutomationPayload
  delivery?: AutomationDelivery
  state: {
    nextRunAtMs?: number
    runningAtMs?: number
    lastRunAtMs?: number
    lastRunStatus?: RunStatus
    lastStatus?: RunStatus
    lastError?: string
    autoDisabled?: { reason: string; atMs: number; consecutiveErrors: number }
    oneShotEnded?: boolean
    lastDeliveryStatus?: DeliveryStatus
    lastDeliveryError?: string
    deliverySuppressionReason?: string
    review?: { configRevision: string; offer?: { kind: string; message?: string; reason: string } }
  }
}

export interface AutomationSuggestion {
  message: string
  reason: string
}

/**
 * Better instructions, from OpenClaw's own daily look at one automation. It can also
 * suggest a script; those are left out, because they run commands without the assistant.
 */
export function suggestionFor(job: Automation): AutomationSuggestion | null {
  const { offer, configRevision } = job.state.review ?? {}
  if (offer?.kind !== 'prompt' || !offer.message || job.canManage === false || configRevision !== job.configRevision) return null
  return { message: offer.message, reason: offer.reason }
}

/** One entry of `cron.runs`. */
export interface AutomationResult {
  ts?: number
  runAtMs?: number
  status?: RunStatus
  error?: string
  summary?: string
  deliveryStatus?: DeliveryStatus
  deliveryError?: string
  deliverySuppressionReason?: string
}

// ── State ────────────────────────────────────────────────────────────

export interface Health {
  kind: 'new' | 'running' | 'ok' | 'failed' | 'undelivered' | 'skipped' | 'stopped'
  detail?: string
}

function health(kind: Health['kind'], detail?: string): Health {
  return detail ? { kind, detail } : { kind }
}

/** Upstream reports a run whose result never arrived as "ok". */
export function resultHealth(result: AutomationResult): Health {
  if (result.status === 'error') return health('failed', result.error)
  if (result.status === 'skipped') return health('skipped', result.error)
  if (result.deliveryStatus === 'not-delivered' && !result.deliverySuppressionReason) {
    return health('undelivered', result.deliveryError)
  }
  return health('ok')
}

export function automationHealth({ state }: Automation): Health {
  if (state.runningAtMs) return health('running')
  if (state.autoDisabled) return health('stopped', state.lastError)
  const status = state.lastRunStatus ?? state.lastStatus
  if (!status) return health('new')
  return resultHealth({
    status,
    error: state.lastError,
    deliveryStatus: state.lastDeliveryStatus,
    deliveryError: state.lastDeliveryError,
    deliverySuppressionReason: state.deliverySuppressionReason,
  })
}

/** Reads a `cron` event. Reports the first failure after a good run; `failing` remembers the rest. */
export function newlyFailed(event: any, failing: Set<string>): { name: string; kind: 'failed' | 'undelivered' } | null {
  if (event?.action !== 'finished') return null
  const { kind } = resultHealth(event)
  if (kind !== 'failed' && kind !== 'undelivered') {
    failing.delete(event.jobId)
    return null
  }
  if (failing.has(event.jobId)) return null
  failing.add(event.jobId)
  return { name: event.job?.name ?? '', kind }
}

// ── What it does ─────────────────────────────────────────────────────

export function describeInstruction(payload: AutomationPayload): string {
  return payload.message ?? payload.text ?? payload.argv?.join(' ') ?? payload.script ?? ''
}

/** The check OpenClaw adds by itself (src/cron/default-proactive-job.ts). */
export function isProactiveCheck(job: Automation): boolean {
  return job.payload.skipIfScratchEmpty === true && job.name.startsWith('Proactive check (')
}

export function nameFor(name: string, message: string): string {
  if (name.trim()) return name.trim()
  const text = message.trim().replace(/\s+/g, ' ')
  return text.length > 40 ? `${text.slice(0, 40).trimEnd()}…` : text
}

// ── When ─────────────────────────────────────────────────────────────

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const CRON_LOCALES: Record<string, string> = { de: 'de', es: 'es', ja: 'ja', pt: 'pt_BR', zh: 'zh_CN' }

export type Repeat = 'minutes' | 'hours' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'once' | 'custom' | 'keep'

export interface AutomationForm {
  name: string
  message: string
  agentId: string
  destination: string
  repeat: Repeat
  every: number
  time: string
  weekday: number
  monthDay: number
  date: string
  expr: string
}

export function newForm(): AutomationForm {
  return {
    name: '', message: '', agentId: '', destination: '',
    repeat: 'daily', every: 1, time: '09:00', weekday: 1, monthDay: 1, date: '', expr: '',
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Upstream reads a time without a zone as UTC. */
function parseAt(at: string | undefined): Date | null {
  if (!at) return null
  const zoned = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(at) || !at.includes('T') ? at : `${at}Z`
  const date = new Date(zoned)
  return Number.isNaN(date.getTime()) ? null : date
}

function readSchedule(schedule: AutomationSchedule): Partial<AutomationForm> {
  if (schedule.kind === 'at') {
    const at = parseAt(schedule.at)
    if (!at) return { repeat: 'keep' }
    return {
      repeat: 'once',
      date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`,
      time: `${pad(at.getHours())}:${pad(at.getMinutes())}`,
    }
  }
  if (schedule.kind === 'every' && schedule.everyMs) {
    if (schedule.everyMs % HOUR === 0) return { repeat: 'hours', every: schedule.everyMs / HOUR }
    if (schedule.everyMs % MINUTE === 0) return { repeat: 'minutes', every: schedule.everyMs / MINUTE }
  }
  if (schedule.kind === 'cron' && schedule.expr) {
    const custom = { repeat: 'custom' as const, expr: schedule.expr }
    const match = schedule.expr.trim().match(/^(\d{1,2}) (\d{1,2}) (\*|\d{1,2}) \* (\*|1-5|[0-6])$/)
    if (!match) return custom
    const [, minute, hour, monthDay, weekday] = match
    const time = `${pad(Number(hour))}:${pad(Number(minute))}`
    if (monthDay !== '*') return weekday === '*' ? { repeat: 'monthly', time, monthDay: Number(monthDay) } : custom
    if (weekday === '*') return { repeat: 'daily', time }
    if (weekday === '1-5') return { repeat: 'weekdays', time }
    return { repeat: 'weekly', time, weekday: Number(weekday) }
  }
  return { repeat: 'keep' }
}

type FormError = 'message' | 'time' | 'past' | 'destination'

function writeSchedule(
  form: AutomationForm, now: number, previous?: AutomationSchedule,
): { schedule: AutomationSchedule } | { error: FormError } {
  if (form.repeat === 'once') {
    const at = new Date(`${form.date}T${form.time}`)
    if (!form.date || Number.isNaN(at.getTime())) return { error: 'time' }
    if (at.getTime() <= now) return { error: 'past' }
    return { schedule: { kind: 'at', at: at.toISOString() } }
  }
  if (form.repeat === 'minutes' || form.repeat === 'hours') {
    if (!Number.isInteger(form.every) || form.every < 1) return { error: 'time' }
    const everyMs = form.every * (form.repeat === 'hours' ? HOUR : MINUTE)
    return { schedule: { ...(previous?.kind === 'every' ? previous : {}), kind: 'every', everyMs } }
  }
  const [hour, minute] = form.time.split(':').map(Number)
  const at = `${minute} ${hour}`
  const expr = {
    daily: `${at} * * *`,
    weekdays: `${at} * * 1-5`,
    weekly: `${at} * * ${form.weekday}`,
    monthly: `${at} ${form.monthDay} * *`,
    custom: form.expr.trim(),
    keep: '',
  }[form.repeat]
  if (form.repeat === 'custom' ? !readCron(expr, 'en') : !form.time) return { error: 'time' }
  return { schedule: { ...(previous?.kind === 'cron' ? previous : {}), kind: 'cron', expr } }
}

/** 12 or 24 hours, as set on this computer and shown in the form. */
const hour12 = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12

function readCron(expr: string, lang: string): string | null {
  try {
    return cronstrue.toString(expr, { locale: CRON_LOCALES[lang] ?? 'en', use24HourTimeFormat: !hour12 })
  } catch {
    return null
  }
}

export function formatDateTime(ms: number, lang: string): string {
  return new Intl.DateTimeFormat(lang, {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12,
  }).format(ms)
}

export function describeSchedule(schedule: AutomationSchedule, t: TFunction, lang: string): string {
  if (schedule.kind === 'at') {
    const at = parseAt(schedule.at)
    return at ? formatDateTime(at.getTime(), lang) : schedule.at ?? ''
  }
  if (schedule.kind === 'every' && schedule.everyMs) {
    const { everyMs } = schedule
    if (everyMs % DAY === 0) return t('automations.everyDays', { count: everyMs / DAY })
    if (everyMs % HOUR === 0) return t('automations.everyHours', { count: everyMs / HOUR })
    return t('automations.everyMinutes', { count: Math.max(1, Math.round(everyMs / MINUTE)) })
  }
  if (schedule.kind === 'cron' && schedule.expr) {
    const { repeat, time } = readSchedule(schedule)
    const label = { daily: 'automations.repeatDaily', weekdays: 'automations.repeatWeekdays' }[repeat as string]
    const text = label
      ? `${t(label)}, ${new Intl.DateTimeFormat(lang, { hour: 'numeric', minute: '2-digit', hour12 }).format(new Date(`2027-01-04T${time}`))}`
      : readCron(schedule.expr, lang) ?? schedule.expr
    const local = Intl.DateTimeFormat().resolvedOptions().timeZone
    return schedule.tz && schedule.tz !== local ? `${text} (${schedule.tz})` : text
  }
  return t('automations.onEvent')
}

// ── Where the result goes ────────────────────────────────────────────

export interface ChatDestination {
  value: string
  channel: string
  channelLabel: string
  label: string
  to: string
  accountId: string
  threadId?: string
}

/** `here`: only this page shows the result. `owner`: upstream finds the owner's own chat. */
export type Destination = ChatDestination | { value: 'here' } | { value: 'owner' }

export const isChat = (destination: Destination): destination is ChatDestination => 'to' in destination

/** Chats the assistant knows, without asking the chat apps. */
export async function loadKnownChats(request: GatewayRequest, agentId: string, channel?: string): Promise<any[]> {
  const result = await request('conversations.list', { agentId, limit: 100, ...(channel ? { channel } : {}) })
  return result?.conversations ?? []
}

export async function loadDestinations(
  request: GatewayRequest, agentId: string,
): Promise<{ connected: string[]; destinations: Destination[] }> {
  const [status, pairing] = await Promise.all([
    request('channels.status', {}),
    request('channels.pairing.list', {}).catch(() => null),
  ])
  const channels = Object.entries(status?.channelAccounts ?? {})
    .filter(([, accounts]) => (accounts as any[]).some((a) => a.configured === true && a.enabled !== false))
    .map(([id]) => ({ id, label: String(status.channelLabels?.[id] ?? id) }))
  const chats = await Promise.all(
    channels.map(async ({ id, label }) => {
      const known = await loadKnownChats(request, agentId, id).catch(() => [])
      return known.map((chat): ChatDestination => ({
        value: chat.conversationRef,
        channel: chat.channel,
        channelLabel: label,
        label: chat.label || chat.target,
        to: chat.target,
        accountId: chat.accountId,
        ...(chat.threadId ? { threadId: chat.threadId } : {}),
      }))
    }),
  )
  return {
    connected: channels.map((channel) => channel.label),
    destinations: [
      ...(pairing?.commandOwnerConfigured ? [{ value: 'owner' as const }] : []),
      ...chats.flat(),
      { value: 'here' as const },
    ],
  }
}

/**
 * The form value for where the result goes now: '' when it goes nowhere,
 * 'current' when it is a place outside the list. Automations made in a chat
 * answer there without naming it.
 */
export function destinationValue(job: Automation, destinations: Destination[]): string {
  const { delivery } = job
  if (delivery?.mode === 'none') return 'here'
  if (delivery?.target === 'owner') return destinations.some((d) => d.value === 'owner') ? 'owner' : 'current'
  if (!delivery?.to) return job.sessionKey || job.sessionTarget !== 'isolated' ? 'current' : ''
  const same = destinations.find(
    (d) =>
      isChat(d) &&
      d.channel === delivery.channel &&
      d.to === delivery.to &&
      (!delivery.accountId || d.accountId === delivery.accountId) &&
      String(d.threadId ?? '') === String(delivery.threadId ?? ''),
  )
  return same?.value ?? 'current'
}

function writeDelivery(destination: Destination): Record<string, unknown> {
  if (destination.value === 'here') return { mode: 'none' }
  if (!isChat(destination)) return { mode: 'announce', target: 'owner' }
  const { channel, to, accountId, threadId } = destination
  return { mode: 'announce', channel, to, accountId, ...(threadId ? { threadId } : {}) }
}

// ── Form ─────────────────────────────────────────────────────────────

export function readForm(job: Automation, destinations: Destination[] = []): AutomationForm {
  return {
    ...newForm(),
    name: job.name,
    message: describeInstruction(job.payload),
    agentId: job.agentId ?? '',
    destination: destinationValue(job, destinations),
    ...readSchedule(job.schedule),
  }
}

export function createParams(
  form: AutomationForm, destinations: Destination[], now = Date.now(),
): { params: Record<string, unknown> } | { error: FormError } {
  const message = form.message.trim()
  if (!message) return { error: 'message' }
  const when = writeSchedule(form, now)
  if ('error' in when) return when
  const destination = destinations.find((d) => d.value === form.destination)
  if (!destination) return { error: 'destination' }
  return {
    params: {
      name: nameFor(form.name, message),
      ...(form.agentId ? { agentId: form.agentId } : {}),
      enabled: true,
      schedule: when.schedule,
      sessionTarget: 'isolated',
      wakeMode: 'now',
      payload: { kind: 'agentTurn', message },
      delivery: writeDelivery(destination),
      ...(form.repeat === 'once' ? { deleteAfterRun: destination.value !== 'here' } : {}),
    },
  }
}

const SCHEDULE_FIELDS = ['repeat', 'every', 'time', 'weekday', 'monthDay', 'date', 'expr'] as const

/** Only what was changed, so an edit never moves or rewrites the rest. */
export function updatePatch(
  job: Automation, form: AutomationForm, destinations: Destination[], now = Date.now(),
): { patch: Record<string, unknown> } | { error: FormError } {
  const before = readForm(job, destinations)
  const message = form.message.trim()
  if (!message) return { error: 'message' }
  const patch: Record<string, unknown> = {}
  const name = nameFor(form.name, message)
  if (name !== before.name) patch.name = name
  if (message !== before.message.trim()) patch.payload = { kind: 'agentTurn', message }
  if (form.agentId && form.agentId !== before.agentId) patch.agentId = form.agentId

  if (form.repeat !== 'keep' && SCHEDULE_FIELDS.some((field) => form[field] !== before[field])) {
    const when = writeSchedule(form, now, job.schedule)
    if ('error' in when) return when
    patch.schedule = when.schedule
    if (form.repeat === 'once' && !job.enabled) patch.enabled = true
  }

  if (!form.destination) return { error: 'destination' }
  if (form.destination !== 'current' && form.destination !== before.destination) {
    const destination = destinations.find((d) => d.value === form.destination)
    if (!destination) return { error: 'destination' }
    patch.delivery = {
      target: null, channel: null, to: null, accountId: null, threadId: null, bestEffort: false,
      ...writeDelivery(destination),
    }
  }
  if (form.repeat === 'once' && (patch.schedule || patch.delivery)) {
    patch.deleteAfterRun = form.destination !== 'here'
  }
  return { patch }
}
