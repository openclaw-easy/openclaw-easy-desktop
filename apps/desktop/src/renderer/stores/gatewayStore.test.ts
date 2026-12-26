import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachGateway, patchGatewayConfig, useGatewayStore } from './gatewayStore'

let detach: (() => void) | undefined
afterEach(() => detach?.())

function fakeGateway(config: any, onPatch: (params: any) => any = () => ({ ok: true })) {
  let revision = 1
  const request = vi.fn(async (method: string, params: any) => {
    if (method === 'config.get') return { hash: `h${revision++}`, sourceConfig: config }
    return onPatch(params)
  })
  detach = attachGateway(request)
  const patches = () => request.mock.calls.filter(([m]) => m === 'config.patch').map(([, p]) => ({ ...p, raw: JSON.parse(p.raw) }))
  return { request, patches }
}

describe('attachGateway', () => {
  it('forgets a closed connection, but not the one that replaced it', () => {
    const first = vi.fn()
    const second = vi.fn()
    const detachFirst = attachGateway(first)
    detach = attachGateway(second)
    detachFirst()
    expect(useGatewayStore.getState().request).toBe(second)
    detach()
    expect(useGatewayStore.getState().request).toBeNull()
  })
})

describe('patchGatewayConfig', () => {
  it('sends only the change, against the version it was made for, and confirms removed list entries', async () => {
    const { patches } = fakeGateway({ channels: { telegram: { allowFrom: ['*', '42'] } } })
    await patchGatewayConfig(() => ({ channels: { telegram: { allowFrom: ['42'] } } }))
    expect(patches()).toEqual([
      {
        raw: { channels: { telegram: { allowFrom: ['42'] } } },
        baseHash: 'h1',
        replacePaths: ['channels.telegram.allowFrom'],
        response: 'summary',
      },
    ])
  })

  it('sends nothing when there is nothing to change', async () => {
    const { patches } = fakeGateway({})
    await patchGatewayConfig(() => ({}))
    expect(patches()).toEqual([])
  })

  it('works out the change again when someone else saved in between', async () => {
    let conflicts = 1
    const { patches } = fakeGateway({ n: 1 }, () => {
      if (conflicts-- > 0) throw new Error('{"message":"config changed since last load; re-run config.get and retry"}')
    })
    const build = vi.fn(() => ({ n: 2 }))
    await patchGatewayConfig(build)
    expect(build).toHaveBeenCalledTimes(2)
    expect(patches().map((p) => p.baseHash)).toEqual(['h1', 'h2'])
  })

  it('reports a refused change', async () => {
    fakeGateway({}, () => {
      throw new Error('{"code":"INVALID_REQUEST","message":"invalid config"}')
    })
    await expect(patchGatewayConfig(() => ({ a: 1 }))).rejects.toThrow('invalid config')
  })

  it('fails when the assistant is not running', async () => {
    await expect(patchGatewayConfig(() => ({ a: 1 }))).rejects.toThrow()
  })
})
