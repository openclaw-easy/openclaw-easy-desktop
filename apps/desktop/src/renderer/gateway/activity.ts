import { createStore, type StoreApi } from 'zustand/vanilla'
import type { LogEntry } from '../components/dashboard/types'
import type { GatewayClient } from './gateway-client'
import { followSessions } from './follow-sessions'

export interface ActivityItem {
  id: string
  at: number
  group: 'messages' | 'system'
  failed: boolean
  /** Which sentence to show; a key under `activity.events`. */
  text: string
  channel?: string
  model?: string
  /** Tools used on the way, in the order they were used. */
  tools?: string[]
}

export interface ActivityState {
  items: ActivityItem[]
  failed: boolean
}

const LIMIT = 500
/** The Gateway writes a record a moment after it announces the change. */
const WRITE_MS = 1000
const CRON = /^agent:[^:]+:cron:/
const CHANNEL = /^agent:[^:]+:(?!direct:|dm:)([^:]+):(?:[^:]+:)?(?:direct|dm|group|channel):/

/** The Gateway's activity records, newest first, as lines a person can follow. */
export function fromRecords(events: any[]): ActivityItem[] {
  const tools = new Map<string, Set<string>>()
  for (const event of [...events].reverse()) {
    if (event.kind !== 'tool_action' || !event.toolName) continue
    tools.set(event.runId, (tools.get(event.runId) ?? new Set()).add(event.toolName))
  }
  return events.flatMap((event): ActivityItem[] => {
    const text = event.kind === 'message' ? messageText(event) : event.kind === 'agent_run' ? runText(event) : null
    if (!text) return []
    return [
      {
        id: event.eventId,
        at: event.occurredAt,
        group: text.startsWith('task') ? 'system' : 'messages',
        failed: text.endsWith('Failed'),
        text,
        channel: event.channel ?? event.sessionKey?.match(CHANNEL)?.[1],
        tools: event.kind === 'agent_run' ? [...(tools.get(event.runId) ?? [])] : undefined,
      },
    ]
  })
}

function runText({ status, sessionKey = '' }: any): string | null {
  if (status === 'started') return null
  const [done, stopped, failed] = CRON.test(sessionKey)
    ? ['taskRan', 'taskStopped', 'taskFailed']
    : ['replied', 'replyStopped', 'replyFailed']
  return status === 'succeeded' ? done : status === 'cancelled' ? stopped : failed
}

function messageText({ direction, status }: any): string | null {
  const [done, failed] = direction === 'inbound' ? ['received', 'receiveFailed'] : ['sent', 'sendFailed']
  return status === 'succeeded' ? done : status === 'failed' ? failed : null
}

const LOG_LINES: Array<[RegExp, (match: RegExpMatchArray) => Partial<ActivityItem> & { text: string }]> = [
  [/\[gateway\]\s+(?:gateway )?ready\b/, () => ({ text: 'ready' })],
  [/\[gateway\]\s+agent model:\s+([^\s(]+\/[^\s(]+)/, ([, model]) => ({ text: 'usingModel', model })],
  [/\[(\w+)\]\s+\[[^\]]+\]\s+starting provider/, ([, channel]) => ({ text: 'connecting', channel })],
  [/\[telegram\].*getUpdates conflict/, () => ({ text: 'telegramConflict', channel: 'telegram', failed: true })],
]

/** Starting up and connecting is not in the records, only in the log. Newest first. */
export function fromLogs(logs: LogEntry[]): ActivityItem[] {
  return logs
    .flatMap((log, index): ActivityItem[] => {
      const line = typeof log === 'string' ? log : `${log.timestamp ?? ''} ${log.message ?? log.fullEntry ?? ''}`
      const at = Date.parse(line.match(/\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)?/)?.[0] ?? '')
      if (Number.isNaN(at)) return []
      for (const [pattern, describe] of LOG_LINES) {
        const match = line.match(pattern)
        if (match) return [{ id: `log-${at}-${index}`, at, group: 'system', failed: false, ...describe(match) }]
      }
      return []
    })
    .reverse()
}

export class ActivityFeed {
  readonly state: StoreApi<ActivityState> = createStore<ActivityState>(() => ({ items: [], failed: false }))

  constructor(private readonly gateway: GatewayClient) {}

  attach(): () => void {
    return followSessions(this.gateway, () => void this.refresh(), WRITE_MS)
  }

  async refresh(): Promise<void> {
    try {
      const { events } = await this.gateway.request('audit.activity.list', { limit: LIMIT })
      this.state.setState({ items: fromRecords(events), failed: false })
    } catch {
      this.state.setState({ failed: true })
    }
  }
}
