import { useStore } from 'zustand'
import { DEFAULT_GATEWAY_PORT, MAIN_SESSION } from '../../shared/constants'
import { attachDmAccess } from '../stores/dmAccessStore'
import type { GatewayRequest } from '../stores/gatewayStore'
import { ApprovalQueue } from './approvals'
import { ChatSession } from './chat-session'
import { ConversationList } from './conversations'
import { GatewayClient } from './gateway-client'

const api = () => window.electronAPI

/** The one connection every page shares. */
export const gateway = new GatewayClient({
  url: async () => `ws://localhost:${(await api().getGatewayPort().catch(() => 0)) || DEFAULT_GATEWAY_PORT}/`,
  token: () => api().getGatewayToken(),
  signDevice: (request) => api().buildDeviceIdentity(request),
  appVersion: () => api().getAppVersion(),
  platform: navigator.platform,
  locale: navigator.language,
  userAgent: navigator.userAgent,
})

/** For pages about things only a running assistant knows. Null while it is not connected. */
export function useGatewayRequest(): GatewayRequest | null {
  return useStore(gateway.state, ({ status }) => (status === 'ready' ? gateway.request : null))
}

export const chat = new ChatSession(gateway, MAIN_SESSION)
export const approvals = new ApprovalQueue(gateway)

/** Returns the key of an empty conversation, reusing the open one if nothing was said in it. */
export async function startConversation(): Promise<string> {
  const { conversation, rows, outbox } = chat.state.getState()
  if (conversation && !conversation.isMain && !conversation.readOnly && rows.length === 0 && outbox.length === 0) {
    return conversation.key
  }
  return new ConversationList(gateway).create()
}

/** Connect and keep every page up to date until the returned function is called. */
export function startGateway(): () => void {
  const detach = [chat.attach(), approvals.attach()]
  let detachAccess: (() => void) | null = null
  const unsubscribe = gateway.state.subscribe(({ status }, before) => {
    if (status === before.status) return
    detachAccess?.()
    detachAccess = status === 'ready' ? attachDmAccess(gateway.request) : null
  })
  gateway.start()
  return () => {
    gateway.stop()
    unsubscribe()
    detachAccess?.()
    detach.forEach((off) => off())
  }
}
