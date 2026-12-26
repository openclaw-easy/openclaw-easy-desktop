import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachGateway } from './gatewayStore'
import { disconnectChannel, restartChannel } from './channelConnection'

let detach: (() => void) | undefined
afterEach(() => {
  detach?.()
  detach = undefined
  vi.unstubAllGlobals()
})

describe('disconnectChannel', () => {
  it('signs WhatsApp out and then keeps it off', async () => {
    const calls: Array<[string, any]> = []
    detach = attachGateway(async (method, params) => {
      calls.push([method, params])
      return method === 'config.get' ? { hash: 'h', sourceConfig: { channels: { whatsapp: { enabled: true } } } } : {}
    })
    await disconnectChannel('whatsapp')
    expect(calls[0]).toEqual(['channels.logout', { channel: 'whatsapp' }])
    const patch = calls.find(([method]) => method === 'config.patch')![1]
    expect(JSON.parse(patch.raw)).toEqual({ channels: { whatsapp: { enabled: false } } })
  })

  it('does not report WhatsApp as disconnected while the phone is still linked', async () => {
    await expect(disconnectChannel('whatsapp')).rejects.toThrow('not running')
    detach = attachGateway(async () => Promise.reject(new Error('busy')))
    await expect(disconnectChannel('whatsapp')).rejects.toThrow('busy')
  })

  it('passes on why another app could not be disconnected', async () => {
    const answer = vi.fn(async (_id: string) => ({ success: false, error: 'disk full' }))
    vi.stubGlobal('window', { electronAPI: { disconnectChannel: answer } })
    await expect(disconnectChannel('slack')).rejects.toThrow('disk full')
    expect(answer).toHaveBeenCalledWith('slack')
  })
})

describe('restartChannel', () => {
  it('makes a running bot sign in again', async () => {
    const running = new Set(['discord'])
    let logins = 0
    detach = attachGateway(async (method, params: any) => {
      if (method === 'channels.stop') running.delete(params.channel)
      if (method === 'channels.start' && !running.has(params.channel)) {
        running.add(params.channel)
        logins++
      }
      return {}
    })
    await restartChannel('discord')
    expect(logins).toBe(1)
    expect(running.has('discord')).toBe(true)
  })
})
