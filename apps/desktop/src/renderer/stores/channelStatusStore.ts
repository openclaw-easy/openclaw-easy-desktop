import { create } from 'zustand'
import { isEntry } from '../../shared/channelAccess'
import { callGateway, useGatewayStore } from './gatewayStore'

/** `offline`: set up, but the assistant is not running. */
export type ChannelState = 'connected' | 'starting' | 'problem' | 'offline'

export type ChannelIssue = 'intent' | 'permissions' | 'config' | 'auth' | 'runtime'
const ISSUES: readonly ChannelIssue[] = ['auth', 'intent', 'permissions', 'config', 'runtime']

export interface ChannelStatus {
  state: ChannelState
  issue?: ChannelIssue
  /** The assistant's own words, in English. */
  detail?: string
  lastInboundAt?: number
}

/** Chat apps that are set up, by channel id. */
export const useChannelStatusStore = create<{ statuses: Record<string, ChannelStatus> }>(() => ({ statuses: {} }))

const POLL_MS = 15_000
const FAST_POLL_MS = 2_000
const FAST_FOR_MS = 30_000
/** A short interruption is no reason to show every chat app as offline. */
const RECONNECT_GRACE_MS = 3_000

let fastUntil = 0
let expected: string | undefined
let poke: (() => void) | null = null

const RANK: readonly ChannelState[] = ['connected', 'starting', 'problem']

function signedOut(account: any): boolean {
  return account.healthState === 'logged-out'
}

function isSetUp(channelId: string, account: any): boolean {
  if (!isEntry(account) || account.enabled === false) return false
  if (signedOut(account)) return true
  return account.configured !== false && (channelId !== 'whatsapp' || account.linked === true)
}

function accountState(account: any): ChannelState {
  if (signedOut(account)) return 'problem'
  if (account.running) {
    if (account.connected !== false) return 'connected'
    return account.lastError ? 'problem' : 'starting'
  }
  if (account.restartPending) return 'starting'
  return account.lastError || account.lastStopAt ? 'problem' : 'starting'
}

/** Read the answer to `channels.status`. */
export function readChannelStatuses(result: any): Record<string, ChannelStatus> {
  const accountsById = isEntry(result?.channelAccounts) ? result.channelAccounts : {}
  const issues: any[] = Array.isArray(result?.statusIssues) ? result.statusIssues : []
  const statuses: Record<string, ChannelStatus> = {}
  for (const [id, listed] of Object.entries(accountsById)) {
    const accounts = (Array.isArray(listed) ? listed : []).filter((account) => isSetUp(id, account))
    if (accounts.length === 0) continue
    const states = accounts.map(accountState)
    const state = RANK.find((rank) => states.includes(rank))!
    const issue = issues
      .filter((entry) => entry?.channel === id && accounts.some((account) => account.accountId === entry.accountId))
      .sort((a, b) => ISSUES.indexOf(a.kind) - ISSUES.indexOf(b.kind))[0]
    const kind: ChannelIssue | undefined = issue?.kind ?? (accounts.some(signedOut) ? 'auth' : undefined)
    const detail = issue?.message ?? (state === 'connected' ? undefined : accounts.find((a) => a.lastError)?.lastError)
    const lastInboundAt = Math.max(...accounts.map((account) => Number(account.lastInboundAt) || 0))
    statuses[id] = {
      state,
      ...(kind ? { issue: kind } : {}),
      ...(detail ? { detail: String(detail) } : {}),
      ...(lastInboundAt > 0 ? { lastInboundAt } : {}),
    }
  }
  return statuses
}

/** Look again now. `probe` asks the chat app itself, which can take some seconds. */
export async function refreshChannelStatus(probe?: string): Promise<void> {
  if (useGatewayStore.getState().request) {
    const params = probe ? { channel: probe, probe: true, timeoutMs: 10_000 } : {}
    const fresh = readChannelStatuses(await callGateway('channels.status', params))
    if (expected && (fresh[expected] || Date.now() >= fastUntil)) expected = undefined
    useChannelStatusStore.setState(({ statuses }) => {
      const pending: Record<string, ChannelStatus> = expected ? { [expected]: { state: 'starting' } } : {}
      if (!probe) return { statuses: { ...fresh, ...pending } }
      const { [probe]: _old, ...others } = statuses
      return { statuses: { ...others, ...fresh, ...pending } }
    })
    return
  }
  const saved = (await window.electronAPI?.getConnectedChannels?.()) ?? []
  if (useGatewayStore.getState().request) return
  useChannelStatusStore.setState({ statuses: Object.fromEntries(saved.map((id) => [id, { state: 'offline' }])) })
}

/**
 * Follow the chat apps closely for a moment, after one was connected or
 * disconnected. `connecting` shows as starting until the assistant has loaded it.
 */
export function expectChannelChange(connecting?: string): void {
  fastUntil = Date.now() + FAST_FOR_MS
  expected = connecting
  if (connecting && useGatewayStore.getState().request) {
    useChannelStatusStore.setState(({ statuses }) => ({ statuses: { ...statuses, [connecting]: { state: 'starting' } } }))
  }
  poke?.()
}

/** Keep the store up to date until the returned function is called. */
export function watchChannelStatus(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  const check = async () => {
    await refreshChannelStatus().catch((error) => console.warn('[channelStatus] Check failed:', error))
    if (!stopped) schedule(Date.now() < fastUntil ? FAST_POLL_MS : POLL_MS)
  }
  const schedule = (ms: number) => {
    clearTimeout(timer)
    timer = setTimeout(check, ms)
  }
  poke = () => schedule(0)
  const unsubscribe = useGatewayStore.subscribe(({ request }) => schedule(request ? 0 : RECONNECT_GRACE_MS))
  schedule(0)
  return () => {
    stopped = true
    poke = null
    clearTimeout(timer)
    unsubscribe()
  }
}
