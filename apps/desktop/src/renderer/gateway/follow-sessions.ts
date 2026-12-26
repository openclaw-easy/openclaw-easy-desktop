import type { GatewayClient } from './gateway-client'

/**
 * Calls `refresh` now, after every reconnect and shortly after something changed
 * in any conversation. Returns a function that stops this.
 */
export function followSessions(gateway: GatewayClient, refresh: () => void, settleMs = 300): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  const follow = () => {
    void gateway.request('sessions.subscribe', {}).catch(() => undefined)
    refresh()
  }
  const detach = [
    gateway.state.subscribe((now, before) => {
      if (now.status === 'ready' && before.status !== 'ready') follow()
    }),
    gateway.on('sessions.changed', () => {
      timer ??= setTimeout(() => {
        timer = null
        refresh()
      }, settleMs)
    }),
  ]
  if (gateway.state.getState().status === 'ready') follow()
  return () => {
    detach.forEach((off) => off())
    if (timer) clearTimeout(timer)
    void gateway.request('sessions.unsubscribe', {}).catch(() => undefined)
  }
}
