import { create } from 'zustand'
import { buildConfigPatch, isEntry, readChannelAccess, userTarget } from '../../shared/channelAccess'
import { attachGateway, callGateway, patchGatewayConfig, useGatewayStore, type GatewayRequest } from './gatewayStore'

export interface DmAccessRequest {
  requestId: string
  channel: string
  channelLabel: string
  accountId: string
  senderId: string
  senderName: string | null
  notifySupported: boolean
}

interface DmAccessState {
  status: 'offline' | 'loading' | 'ready' | 'error'
  requests: DmAccessRequest[]
}

export const useDmAccessStore = create<DmAccessState>(() => ({ status: 'offline', requests: [] }))

const POLL_MS = 15_000
const MAX_NAME_LENGTH = 60

let revision = 0
const connection = () => useGatewayStore.getState().request

// Sender names come from strangers: drop control and text-direction characters
// that could disguise who is asking.
function cleanName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const name = value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim()
  return name.length > MAX_NAME_LENGTH ? `${name.slice(0, MAX_NAME_LENGTH)}…` : name || null
}

export function parseDmAccessRequests(payload: any): DmAccessRequest[] {
  if (!Array.isArray(payload?.requests)) return []
  return payload.requests.flatMap((r: any) => {
    if (![r?.requestId, r?.channel, r?.accountId, r?.senderId].every((v) => typeof v === 'string' && v)) return []
    const meta = r.metadata ?? {}
    return [
      {
        requestId: r.requestId,
        channel: r.channel,
        channelLabel: typeof r.channelLabel === 'string' && r.channelLabel ? r.channelLabel : r.channel,
        accountId: r.accountId,
        senderId: r.senderId,
        senderName:
          cleanName(meta.name) ??
          cleanName([meta.firstName, meta.lastName].filter(Boolean).join(' ')) ??
          cleanName(meta.username) ??
          cleanName(meta.tag),
        notifySupported: r.notifySupported === true,
      },
    ]
  })
}

export async function refreshDmAccess(): Promise<void> {
  const request = connection()
  if (!request) return
  const started = ++revision
  try {
    const payload = await request('channels.pairing.list', {})
    if (connection() === request && revision === started) {
      useDmAccessStore.setState({ status: 'ready', requests: parseDmAccessRequests(payload) })
    }
  } catch (error) {
    if (connection() === request && revision === started) {
      console.warn('[DmAccess] Could not load approval requests:', error)
      useDmAccessStore.setState({ status: 'error', requests: [] })
    }
  }
}

/** Follow the approval queue while this connection to the gateway lives. Returns a detach function. */
export function attachDmAccess(request: GatewayRequest, pollMs: number = POLL_MS): () => void {
  const detachGateway = attachGateway(request)
  useDmAccessStore.setState({ status: 'loading', requests: [] })
  void refreshDmAccess()
  const timer = setInterval(() => void refreshDmAccess(), pollMs)
  return () => {
    clearInterval(timer)
    if (connection() !== request) return
    detachGateway()
    useDmAccessStore.setState({ status: 'offline', requests: [] })
  }
}

const NAMES_KEY = 'approvedPeopleNames'

/** Names of people approved on this computer, by `<channel>:<id>`; the config only holds their IDs. */
export function approvedNames(): Record<string, string> {
  try {
    const names = JSON.parse(localStorage.getItem(NAMES_KEY) ?? '{}')
    return isEntry(names) ? names : {}
  } catch {
    return {}
  }
}

function rememberName(r: DmAccessRequest): void {
  if (!r.senderName) return
  try {
    localStorage.setItem(NAMES_KEY, JSON.stringify({ ...approvedNames(), [`${r.channel}:${r.senderId}`]: r.senderName }))
  } catch {
    // Without storage the list shows IDs.
  }
}

function settled(r: DmAccessRequest): void {
  revision++
  useDmAccessStore.setState((state) => ({
    requests: state.requests.filter((other) => other.requestId !== r.requestId),
  }))
  void refreshDmAccess()
}

const target = (r: DmAccessRequest) => ({ channel: r.channel, accountId: r.accountId, requestId: r.requestId })

/** True when the person has to be listed somewhere else than in the chat app's own list. */
function keepsOwnList(config: any, r: DmAccessRequest): boolean {
  const entry = config.channels?.[r.channel]
  const account = entry?.accounts?.[r.accountId]
  return (
    !isEntry(entry) ||
    readChannelAccess(r.channel, entry).groups === null ||
    account?.allowFrom !== undefined ||
    account?.dmPolicy !== undefined
  )
}

/**
 * Let a person in. They go on the list in the config, because an approval kept
 * by the gateway itself cannot be shown or taken back, and is ignored under
 * every policy except "pairing".
 */
export async function approveDmAccess(
  r: DmAccessRequest,
  { isOwner, notice }: { isOwner: boolean; notice: string },
): Promise<void> {
  let native = false
  await patchGatewayConfig((config) => {
    native = keepsOwnList(config, r)
    if (native) return {}
    const { allowFrom, owners } = readChannelAccess(r.channel, config.channels[r.channel], config.commands?.ownerAllowFrom)
    return buildConfigPatch(r.channel, config, {
      allowFrom: [...new Set([...allowFrom, r.senderId])],
      ...(isOwner ? { owners: [...new Set([...owners, r.senderId])] } : {}),
    })
  })
  if (native) {
    await callGateway('channels.pairing.approve', {
      ...target(r),
      ...(r.notifySupported ? { notify: true } : {}),
      ...(isOwner ? { bootstrapCommandOwner: true } : {}),
    })
    settled(r)
    return
  }
  rememberName(r)
  await callGateway('channels.pairing.dismiss', target(r)).catch((error) =>
    console.warn('[DmAccess] Approved, but the request is still listed:', error),
  )
  settled(r)
  if (!r.notifySupported) return
  callGateway('send', {
    channel: r.channel,
    accountId: r.accountId,
    to: userTarget(r.channel, r.senderId),
    message: notice,
    idempotencyKey: `approved-${r.requestId}`,
  }).catch((error) => console.warn('[DmAccess] Could not tell the person they were approved:', error))
}

export async function dismissDmAccess(r: DmAccessRequest): Promise<void> {
  await callGateway('channels.pairing.dismiss', target(r))
  settled(r)
}
