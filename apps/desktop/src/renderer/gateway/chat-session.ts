import { createStore, type StoreApi } from 'zustand/vanilla'
import { answerFailure, FAILURE_TEXTS, type AnswerFailure } from './answer-failure'
import { toChatRows, type ChatMedia, type ChatRow } from './chat-rows'
import { toConversation, type Conversation } from './conversations'
import { GatewayError, errorMessage, isDisconnected, type GatewayClient } from './gateway-client'
import { applyDelta, type LiveReply } from './live-reply'

export interface ChatAttachment {
  fileName: string
  mimeType: string
  /** Base64, without a data URI prefix. */
  content: string
}

export interface ChatDraft {
  text: string
  attachments?: ChatAttachment[]
}

/** A message the user sent that the conversation history does not contain yet. */
export interface OutgoingMessage extends Required<ChatDraft> {
  /** Doubles as the idempotency key, so a retry can never send twice. */
  runId: string
  sessionKey: string
  createdAt: number
  delivery: 'sending' | 'sent' | 'failed'
  error?: string
  /** The Gateway will not accept this run id again; a retry needs a new one. */
  spent?: boolean
}

export interface ActiveRun {
  /** Null when the Gateway says a run is active but not which one. */
  runId: string | null
  text: string
  tool: string | null
  stopping: boolean
  /** The Gateway cannot reach the model and tries again by itself. */
  offline?: boolean
}

export interface ChatProblem {
  kind: AnswerFailure['reason'] | 'stop-failed' | 'load-failed' | 'model-refused'
  text?: string
}

export interface ChatState {
  sessionKey: string
  /** What the Gateway says about this conversation; null until it has answered. */
  conversation: Conversation | null
  rows: ChatRow[]
  outbox: OutgoingMessage[]
  run: ActiveRun | null
  problem: ChatProblem | null
  loaded: boolean
  hasOlder: boolean
}

const PAGE = 100
const MAX_ROWS = 1000

function emptyState(sessionKey: string, outbox: OutgoingMessage[] = []): ChatState {
  return { sessionKey, conversation: null, rows: [], outbox, run: null, problem: null, loaded: false, hasOlder: false }
}

function toMedia({ fileName, mimeType, content }: ChatAttachment): ChatMedia {
  const type = mimeType.startsWith('image/') ? 'image' : 'file'
  return { type, name: fileName, mimeType, dataUrl: `data:${mimeType};base64,${content}` }
}

/** The files of a message that is still here, ready to show. */
export function attachmentMedia(message: { attachments: ChatAttachment[] }): ChatMedia[] {
  return message.attachments.map(toMedia)
}

/** Null for a file that is not on this computer any more. */
function toAttachment({ name, mimeType, dataUrl }: ChatMedia): ChatAttachment | null {
  return dataUrl && mimeType ? { fileName: name, mimeType, content: dataUrl.slice(dataUrl.indexOf(',') + 1) } : null
}

function saysOffline(event: any): boolean {
  return event?.data?.phase === 'retrying' && event.data.reason === 'offline'
}

function newRunId(): string {
  return `msg_${crypto.randomUUID()}`
}

function problemFrom(event: any): ChatProblem {
  const { reason, text } = answerFailure(event.errorMessage, { failoverReason: event.errorKind, ...event.errorDetail })
  return { kind: reason, text }
}

function isAnswerFailure(problem: ChatProblem | null): boolean {
  return problem !== null && problem.kind in FAILURE_TEXTS
}

/**
 * The conversation on screen. The Gateway's history is the record; this keeps
 * the reply being written and the messages that are not in history yet.
 */
export class ChatSession {
  readonly state: StoreApi<ChatState>

  private canonicalKey: string | null = null
  private depth = PAGE
  private loads = 0
  private sends = 0
  /** The next message waits for it, so that the new model answers. */
  private modelChange: Promise<unknown> = Promise.resolve()
  private refreshTimer: ReturnType<typeof setTimeout> | null = null
  private readonly finished = new Set<string>()
  private readonly sentMedia = new Map<string, ChatMedia[]>()

  constructor(
    private readonly gateway: GatewayClient,
    /** The conversation to show when no other is chosen. */
    private readonly home: string,
  ) {
    this.state = createStore<ChatState>(() => emptyState(home))
  }

  /** Follow the connection. Returns a function that lets go of it. */
  attach(): () => void {
    const detach = [
      this.gateway.state.subscribe((now, before) => {
        if (now.status === 'ready' && before.status !== 'ready') this.follow()
      }),
      this.gateway.on('chat', (event) => this.onChat(event)),
      this.gateway.on('agent', (event) => this.onAgent(event)),
      this.gateway.on('session.message', (event) => this.onTranscriptChange(event)),
    ]
    if (this.gateway.state.getState().status === 'ready') this.follow()
    return () => {
      detach.forEach((off) => off())
      if (this.refreshTimer) clearTimeout(this.refreshTimer)
    }
  }

  open(sessionKey: string): void {
    const { sessionKey: current, outbox } = this.state.getState()
    if (sessionKey === current) return
    void this.gateway.request('sessions.messages.unsubscribe', { key: current }).catch(() => undefined)
    this.canonicalKey = null
    this.depth = PAGE
    this.state.setState(emptyState(sessionKey, outbox))
    this.follow()
  }

  /** The conversation was deleted or started over. */
  forget(sessionKey: string): void {
    if (!this.isOpen(sessionKey)) return
    if (this.state.getState().conversation?.isMain) void this.reload()
    else this.open(this.home)
  }

  async send(draft: ChatDraft): Promise<boolean> {
    const message: OutgoingMessage = {
      runId: newRunId(),
      sessionKey: this.state.getState().sessionKey,
      text: draft.text,
      attachments: draft.attachments ?? [],
      createdAt: Date.now(),
      delivery: 'sending',
    }
    this.state.setState(({ outbox }) => ({ outbox: [...outbox, message], problem: null }))
    return this.deliver(message)
  }

  async retry(runId: string): Promise<boolean> {
    const failed = this.state.getState().outbox.find((message) => message.runId === runId && message.delivery === 'failed')
    if (!failed) return false
    const message: OutgoingMessage = {
      ...failed,
      runId: failed.spent ? newRunId() : runId,
      delivery: 'sending',
      error: undefined,
      spent: undefined,
    }
    this.state.setState(({ outbox }) => ({
      outbox: outbox.map((other) => (other.runId === runId ? message : other)),
      problem: null,
    }))
    return this.deliver(message)
  }

  /** The message whose answer failed, if it can be sent again just as it was. */
  unanswered(): ChatDraft | null {
    const { rows, run, problem } = this.state.getState()
    const failed = rows[rows.length - 1]?.kind === 'failure' || isAnswerFailure(problem)
    if (!failed || run) return null
    const question = rows.filter((row) => row.kind === 'message' && row.role === 'user').pop()
    if (question?.kind !== 'message') return null
    const attachments = question.media.map(toAttachment)
    return attachments.includes(null) ? null : { text: question.text, attachments: attachments as ChatAttachment[] }
  }

  discard(runId: string): void {
    this.state.setState(({ outbox }) => ({ outbox: outbox.filter((message) => message.runId !== runId) }))
  }

  async stop(): Promise<void> {
    const { run, sessionKey } = this.state.getState()
    if (!run || run.stopping) return
    this.state.setState({ run: { ...run, stopping: true }, problem: null })
    try {
      await this.gateway.request('chat.abort', {
        sessionKey,
        ...(run.runId ? { runId: run.runId } : {}),
        userInitiated: true,
      })
      await this.reload()
    } catch {
      this.state.setState((state) => ({
        run: state.run && { ...state.run, stopping: false },
        problem: { kind: 'stop-failed' },
      }))
    }
  }

  /** Use another model in this conversation; null for the usual one. */
  async setModel(model: string | null): Promise<void> {
    const { sessionKey, conversation } = this.state.getState()
    if (conversation) {
      this.state.setState({ conversation: { ...conversation, model: model ?? conversation.model, hasOwnModel: model !== null } })
    }
    const change = this.gateway.request('sessions.patch', { key: sessionKey, model })
    this.modelChange = change.catch(() => undefined)
    try {
      await change
    } catch (error) {
      if (this.isOpen(sessionKey)) this.state.setState({ problem: { kind: 'model-refused', text: errorMessage(error) } })
    }
    await this.reload()
  }

  dismissProblem(): void {
    this.state.setState({ problem: null })
  }

  showOlder(): Promise<void> {
    this.depth = Math.min(this.depth + PAGE, MAX_ROWS)
    return this.reload()
  }

  private follow(): void {
    const key = this.state.getState().sessionKey
    void this.gateway.request('sessions.messages.subscribe', { key }).catch(() => undefined)
    void this.reload()
  }

  private async deliver(message: OutgoingMessage): Promise<boolean> {
    const { runId, sessionKey, text, attachments } = message
    this.sends++
    if (attachments.length > 0) this.sentMedia.set(runId, attachmentMedia(message))
    const busy = this.state.getState().run !== null
    if (!busy) this.state.setState({ run: { runId, text: '', tool: null, stopping: false } })
    try {
      if (this.state.getState().conversation?.archived) {
        await this.gateway.request('sessions.patch', { key: sessionKey, archived: false })
      }
      await this.modelChange
      await this.gateway.request('chat.send', {
        sessionKey,
        message: text,
        idempotencyKey: runId,
        deliver: false,
        ...(attachments.length > 0 ? { attachments } : {}),
        ...(busy ? { queueMode: 'followup' } : {}),
      })
      this.patch(runId, { delivery: 'sent' })
      return true
    } catch (error) {
      const spent =
        error instanceof GatewayError && (error.reason === 'chat-input-failed' || error.reason === 'chat-request-conflict')
      this.patch(runId, { delivery: 'failed', error: error instanceof Error ? error.message : undefined, spent })
      this.state.setState(({ run }) => (run?.runId === runId ? { run: null } : {}))
      if (!isDisconnected(error)) void this.reload()
      return false
    }
  }

  private patch(runId: string, change: Partial<OutgoingMessage>): void {
    this.state.setState(({ outbox }) => ({
      outbox: outbox.map((message) => (message.runId === runId ? { ...message, ...change } : message)),
    }))
  }

  private isOpen(sessionKey: unknown): boolean {
    return sessionKey === this.state.getState().sessionKey || (sessionKey !== null && sessionKey === this.canonicalKey)
  }

  private onChat(event: any): void {
    if (!this.isOpen(event?.sessionKey) || this.finished.has(event.runId)) return
    const { run } = this.state.getState()
    if (event.state === 'delta') {
      const before: LiveReply | null = run?.runId === event.runId ? { runId: event.runId, text: run!.text } : null
      const live = applyDelta(before, event)
      this.state.setState({ run: { ...live, tool: null, stopping: run?.stopping ?? false } })
    } else if (event.state === 'status') {
      if (!run?.runId) this.state.setState({ run: { runId: event.runId, text: '', tool: null, stopping: false } })
    } else {
      this.finished.add(event.runId)
      if (event.state === 'error' && !event.suppressErrorNotice) this.state.setState({ problem: problemFrom(event) })
      void this.reload()
    }
  }

  private onAgent(event: any): void {
    if (!this.isOpen(event?.sessionKey)) return
    const { run } = this.state.getState()
    if (!run) return
    if (event.stream === 'tool' && event.data?.phase === 'start') {
      this.state.setState({ run: { ...run, tool: event.data.name ?? null, offline: false } })
    } else if (event.stream === 'run_status' && saysOffline(event) !== (run.offline ?? false)) {
      this.state.setState({ run: { ...run, offline: saysOffline(event) } })
    }
  }

  /** Something was added to the conversation from elsewhere, such as a scheduled task. */
  private onTranscriptChange(event: any): void {
    if (!this.isOpen(event?.sessionKey) || this.state.getState().run || this.refreshTimer) return
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null
      void this.reload()
    }, 200)
  }

  /** Take the Gateway's word for what was said and whether it is still working. */
  private async reload(): Promise<void> {
    const load = ++this.loads
    const sends = this.sends
    const { sessionKey } = this.state.getState()
    const finishedBefore = new Set(this.finished)
    let history: any
    try {
      history = await this.gateway.request('chat.history', { sessionKey, limit: this.depth })
    } catch (error) {
      if (load !== this.loads || isDisconnected(error)) return
      this.state.setState(({ run }) => ({
        loaded: true,
        problem: { kind: 'load-failed' },
        run: run?.runId && this.finished.has(run.runId) ? null : run,
      }))
      return
    }
    if (load !== this.loads) return
    const info = history.sessionInfo ?? {}
    this.canonicalKey = info.key ?? null
    const activeIds: string[] = (info.activeRunIds ?? []).filter((id: string) => !this.finished.has(id))
    const pending = new Map<string, string>((history.pendingInputs?.items ?? []).map((item: any) => [item.runId, item.state]))
    const rows = toChatRows(history.messages ?? []).map((row) => {
      const media = row.kind === 'message' && row.runId ? this.sentMedia.get(row.runId) : undefined
      return media ? { ...row, media } : row
    })
    const known = new Set(rows.flatMap((row) => (row.kind === 'message' && row.runId ? [row.runId] : [])))

    this.state.setState((state) => ({
      conversation: info.key ? toConversation(info) : state.conversation,
      rows,
      loaded: true,
      hasOlder: history.hasMore === true && this.depth < MAX_ROWS,
      outbox: state.outbox.flatMap((message) => {
        const { runId, delivery } = message
        if (message.sessionKey !== sessionKey) return [message]
        if (known.has(runId)) return []
        const waiting = pending.get(runId)
        if (activeIds.includes(runId) || waiting === 'queued') return [{ ...message, delivery: 'sent' as const }]
        if (waiting) return [{ ...message, delivery: 'failed' as const, spent: true }]
        return delivery === 'sent' && finishedBefore.has(runId) ? [] : [message]
      }),
      run: this.sends === sends ? this.activeRun(state.run, history.inFlightRun, activeIds, info) : state.run,
      problem: this.explained(state.problem, rows) ? null : state.problem,
    }))
  }

  private activeRun(current: ActiveRun | null, inFlight: any, activeIds: string[], info: any): ActiveRun | null {
    const keep = (runId: string | null, text: string): ActiveRun =>
      current && current.runId === runId ? { ...current, text: text || current.text } : { runId, text, tool: null, stopping: false }
    if (inFlight?.runId && !this.finished.has(inFlight.runId)) {
      const status = (inFlight.events ?? []).filter((event: any) => event.stream === 'run_status').pop()
      return { ...keep(inFlight.runId, inFlight.text ?? ''), offline: saysOffline(status) }
    }
    if (activeIds.length > 0) return keep(activeIds[0], '')
    const unnamed = info.hasActiveRun === true && info.activeRunIds === undefined
    if (unnamed && !(current?.runId && this.finished.has(current.runId))) return keep(current?.runId ?? null, '')
    const sending = this.state.getState().outbox.some(({ runId, delivery }) => delivery === 'sending' && runId === current?.runId)
    return sending ? current : null
  }

  /** History already shows why the run failed, so the notice would only repeat it. */
  private explained(problem: ChatProblem | null, rows: ChatRow[]): boolean {
    return isAnswerFailure(problem) && rows[rows.length - 1]?.kind === 'failure'
  }
}
