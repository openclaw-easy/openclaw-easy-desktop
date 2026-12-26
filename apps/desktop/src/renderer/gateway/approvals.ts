import { createStore, type StoreApi } from 'zustand/vanilla'
import { GatewayError, type GatewayClient } from './gateway-client'

export type ApprovalDecision = 'allow-once' | 'allow-always' | 'deny'
type ApprovalKind = 'exec' | 'plugin' | 'system-agent'

export interface Approval {
  id: string
  kind: ApprovalKind
  title?: string
  description?: string
  detail?: string
  command?: string
  warning?: string
  folder?: string
  /** Where the command would run: `gateway` is this computer. */
  host?: string
  /** The chat app the request came from, for example `telegram`. */
  channel?: string
  critical: boolean
  decisions: ApprovalDecision[]
  createdAtMs: number
  expiresAtMs: number
}

export interface ApprovalState {
  /** Oldest first. */
  items: Approval[]
  /** The request whose answer is on its way. */
  answering: string | null
  /** The request whose answer did not get through. */
  failed: string | null
}

const SOURCES: Array<{ kind: ApprovalKind; prefix: string }> = [
  { kind: 'exec', prefix: 'exec.approval' },
  { kind: 'plugin', prefix: 'plugin.approval' },
  { kind: 'system-agent', prefix: 'openclaw.approval' },
]
const DECISIONS: ApprovalDecision[] = ['allow-once', 'allow-always', 'deny']
const EXPIRY_GRACE_MS = 100

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined)

function allowedDecisions(kind: ApprovalKind, request: any): ApprovalDecision[] {
  if (kind === 'system-agent') return ['allow-once', 'deny']
  const offered: unknown[] = Array.isArray(request.allowedDecisions) ? request.allowedDecisions : DECISIONS
  const withheld: unknown[] = Array.isArray(request.unavailableDecisions) ? request.unavailableDecisions : []
  return DECISIONS.filter((decision) => decision === 'deny' || (offered.includes(decision) && !withheld.includes(decision)))
}

function parseApproval(kind: ApprovalKind, record: any): Approval | null {
  const request = record?.request
  if (!text(record?.id) || !request || !record.createdAtMs || !record.expiresAtMs || record.canDecide === false) return null
  if (!text(request.command) && !text(request.title)) return null
  return {
    id: record.id,
    kind,
    title: text(request.title),
    description: text(request.description),
    detail: text(request.detail),
    command: text(request.command),
    warning: text(request.warningText),
    folder: text(request.cwd),
    host: text(request.host),
    channel: text(request.turnSourceChannel),
    critical: request.severity === 'critical',
    decisions: allowedDecisions(kind, request),
    createdAtMs: record.createdAtMs,
    expiresAtMs: record.expiresAtMs,
  }
}

function isSettled(error: unknown): boolean {
  return (
    error instanceof GatewayError &&
    (error.reason === 'APPROVAL_NOT_FOUND' ||
      error.reason === 'APPROVAL_ALREADY_RESOLVED' ||
      /unknown or expired approval id/i.test(error.message))
  )
}

/** Things the assistant may only do once the user agrees. */
export class ApprovalQueue {
  readonly state: StoreApi<ApprovalState> = createStore<ApprovalState>(() => ({ items: [], answering: null, failed: null }))

  private expiry: ReturnType<typeof setTimeout> | null = null
  private refreshes = 0
  private readonly settled = new Set<string>()

  constructor(private readonly gateway: GatewayClient) {}

  /** Follow the connection. Returns a function that lets go of it. */
  attach(): () => void {
    const detach = SOURCES.flatMap(({ kind, prefix }) => [
      this.gateway.on(`${prefix}.requested`, (record) => this.add(parseApproval(kind, record))),
      this.gateway.on(`${prefix}.resolved`, (record) => this.settle(record?.id)),
    ])
    detach.push(
      this.gateway.state.subscribe((now, before) => {
        if (now.status === 'ready' && before.status !== 'ready') void this.refresh()
      }),
    )
    return () => {
      detach.forEach((off) => off())
      this.refreshes++
      this.show([])
    }
  }

  async answer(id: string, decision: ApprovalDecision): Promise<void> {
    const { items, answering } = this.state.getState()
    const approval = items.find((item) => item.id === id)
    if (!approval || answering) return
    this.state.setState({ answering: id, failed: null })
    try {
      await this.gateway.request('approval.resolve', { id, kind: approval.kind, decision })
      this.settle(id)
    } catch (error) {
      if (isSettled(error)) this.settle(id)
      else this.state.setState({ failed: id })
    } finally {
      this.state.setState({ answering: null })
    }
  }

  private async refresh(): Promise<void> {
    const refresh = ++this.refreshes
    const known = new Set(this.state.getState().items.map((item) => item.id))
    const lists = await Promise.all(
      SOURCES.map(async ({ kind, prefix }) => {
        const records = await this.gateway.request<unknown[]>(`${prefix}.list`, {}).catch(() => null)
        return { kind, records }
      }),
    )
    if (refresh !== this.refreshes) return
    const failed = new Set(lists.filter(({ records }) => !records).map(({ kind }) => kind))
    const listed = lists.flatMap(({ kind, records }) => (records ?? []).map((record) => parseApproval(kind, record)))
    // Keep what arrived while the lists were loading, and any kind that could not be listed.
    const kept = this.state.getState().items.filter((item) => !known.has(item.id) || failed.has(item.kind))
    this.show([...kept, ...listed.filter((item): item is Approval => item !== null)])
  }

  private add(approval: Approval | null): void {
    if (approval) this.show([...this.state.getState().items, approval])
  }

  private settle(id: unknown): void {
    if (typeof id !== 'string') return
    this.settled.add(id)
    this.show(this.state.getState().items)
  }

  private show(candidates: Approval[]): void {
    const now = Date.now()
    const open = new Map(candidates.map((item) => [item.id, item]))
    const items = [...open.values()]
      .filter((item) => item.expiresAtMs > now && !this.settled.has(item.id))
      .sort((a, b) => a.createdAtMs - b.createdAtMs)
    this.state.setState({ items })
    if (this.expiry) clearTimeout(this.expiry)
    const next = Math.min(...items.map((item) => item.expiresAtMs))
    this.expiry = items.length > 0 ? setTimeout(() => this.show(this.state.getState().items), next - now + EXPIRY_GRACE_MS) : null
  }
}
