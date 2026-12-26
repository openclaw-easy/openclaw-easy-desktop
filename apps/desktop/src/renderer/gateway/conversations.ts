import { createStore, type StoreApi } from 'zustand/vanilla'
import { followSessions } from './follow-sessions'
import type { GatewayClient } from './gateway-client'

export interface Conversation {
  key: string
  sessionId?: string
  /** Missing until the conversation has a name or a first message. */
  title?: string
  isMain: boolean
  channel?: string
  /** It happens somewhere else, such as in a Telegram chat. */
  readOnly: boolean
  /** Put away by the Gateway; it has to be restored before anyone can write in it. */
  archived: boolean
  running: boolean
  updatedAt?: number
  preview?: string
  /** `provider/model` of the next answer. */
  model?: string
  /** The user picked it for this conversation, so changing the default does not change it. */
  hasOwnModel: boolean
}

export interface ConversationListState {
  status: 'loading' | 'ready' | 'failed'
  items: Conversation[]
}

const LIMIT = 200
const ELSEWHERE = /^agent:[^:]+:(?:cron:|(?:[^:]+:){0,2}(?:direct|dm|group|channel):)/

export function toConversation(row: any): Conversation {
  const isMain = row.isMain === true
  return {
    key: row.key,
    sessionId: row.sessionId,
    title: row.label || row.derivedTitle || row.displayName || row.autoLabel || undefined,
    isMain,
    channel: row.channel && row.channel !== 'webchat' ? row.channel : undefined,
    readOnly: Boolean(row.sendDisabledReason) || (!isMain && (row.createdVia === 'channel' || ELSEWHERE.test(row.key))),
    archived: row.archived === true,
    running: row.hasActiveRun === true,
    updatedAt: row.lastActivityAt ?? row.updatedAt ?? undefined,
    preview: row.lastMessagePreview || undefined,
    model: row.modelProvider && row.model ? `${row.modelProvider}/${row.model}` : undefined,
    hasOwnModel: row.modelOverrideSource === 'user',
  }
}

/** All conversations of the assistant, for as long as someone is looking at them. */
export class ConversationList {
  readonly state: StoreApi<ConversationListState> = createStore<ConversationListState>(() => ({ status: 'loading', items: [] }))

  private query = ''
  private activeMinutes = 0
  private loads = 0

  constructor(private readonly gateway: GatewayClient) {}

  /** Follow the list. Returns a function that lets go of it. */
  attach(): () => void {
    return followSessions(this.gateway, () => void this.refresh())
  }

  search(query: string): Promise<void> {
    this.query = query.trim()
    return this.refresh()
  }

  /** Only conversations used in the last `minutes`; 0 shows all. */
  filter(minutes: number): Promise<void> {
    this.activeMinutes = minutes
    return this.refresh()
  }

  async refresh(): Promise<void> {
    const load = ++this.loads
    const scope = {
      archived: 'all',
      excludeSubagents: true,
      sortBy: 'updatedAt',
      ...(this.activeMinutes ? { activeMinutes: this.activeMinutes } : {}),
    }
    const list = this.gateway.request('sessions.list', {
      ...scope,
      limit: LIMIT,
      includeDerivedTitles: true,
      includeLastMessage: true,
      ...(this.query ? { search: this.query } : {}),
    })
    const search = this.query
      ? this.gateway.request('sessions.search', { query: this.query, limit: 25, scope }).catch(() => null)
      : null
    try {
      const [listed, found] = await Promise.all([list, search])
      if (load !== this.loads) return
      const items = new Map<string, Conversation>(listed.sessions.map((row: any) => [row.key, toConversation(row)]))
      const rows = new Map<string, any>((found?.sessions ?? []).map((row: any) => [row.key, row]))
      for (const { sessionKey, snippet } of found?.results ?? []) {
        const row = rows.get(sessionKey)
        if (row && !items.has(sessionKey)) items.set(sessionKey, { ...toConversation(row), preview: snippet })
      }
      this.state.setState({ status: 'ready', items: [...items.values()] })
    } catch {
      if (load === this.loads) this.state.setState({ status: 'failed' })
    }
  }

  /** Returns the key of the new conversation. */
  async create(): Promise<string> {
    const { key } = await this.gateway.request('sessions.create', { agentId: 'main' })
    return key
  }

  async rename({ key }: Conversation, name: string): Promise<void> {
    await this.gateway.request('sessions.patch', { key, label: name.trim() || null })
    await this.refresh()
  }

  /** Deletes the conversation for good. The main one can only start over. */
  async remove({ key, sessionId, isMain }: Conversation): Promise<void> {
    if (isMain) await this.gateway.request('sessions.reset', { key, reason: 'reset' })
    else await this.gateway.request('sessions.delete', { key, ...(sessionId ? { purge: true, expectedSessionId: sessionId } : {}) })
    await this.refresh()
  }
}
