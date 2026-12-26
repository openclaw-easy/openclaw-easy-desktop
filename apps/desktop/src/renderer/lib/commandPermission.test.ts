import { describe, it, expect } from 'vitest'
import { loadCommandPermission, saveCommandMode } from './commandPermission'
import { APP_APPROVED_COMMANDS } from '../../shared/commandPermission'

/** Applies patches the way the Gateway does: objects merge, null deletes, stale hashes are refused. */
function fakeGateway(initial: { config: any; approvals: any }) {
  const state = { ...structuredClone(initial), revision: 1 }
  const calls: string[] = []
  const merge = (target: any, patch: any) => {
    for (const [key, value] of Object.entries<any>(patch)) {
      if (value === null) delete target[key]
      else if (typeof value === 'object') merge((target[key] ??= {}), value)
      else target[key] = value
    }
  }
  const request = async (method: string, params: any) => {
    calls.push(method)
    if (method.endsWith('.get')) {
      return method === 'config.get'
        ? { hash: `h${state.revision}`, config: structuredClone(state.config) }
        : { hash: `h${state.revision}`, file: structuredClone(state.approvals) }
    }
    if (params.baseHash !== `h${state.revision}`) throw new Error('changed since last load')
    state.revision++
    if (method === 'config.patch') merge(state.config, JSON.parse(params.raw))
    else state.approvals = params.file
    return { ok: true }
  }
  return { request, state, calls }
}

const oldApprovals = {
  version: 1,
  defaults: { security: 'deny', ask: 'off' },
  agents: { '*': { security: 'deny', allowlist: APP_APPROVED_COMMANDS.map((pattern) => ({ id: pattern, pattern })) } },
}

describe('command permission through the Gateway', () => {
  it('lets someone who once chose "None" turn commands back on', async () => {
    const { request } = fakeGateway({
      config: { agents: { entries: { main: { tools: { exec: { security: 'deny' } } } } }, tools: { exec: { security: 'deny' } } },
      approvals: oldApprovals,
    })
    expect((await loadCommandPermission(request)).state).toBe('deny')
    await saveCommandMode(request, 'ask')
    expect(await loadCommandPermission(request)).toMatchObject({ state: 'ask', appListActive: false })
  })

  it('leaves the saved approvals alone when they do not get in the way', async () => {
    const { request, calls } = fakeGateway({ config: {}, approvals: { version: 1, agents: {} } })
    await saveCommandMode(request, 'deny')
    expect(calls).not.toContain('exec.approvals.set')
    expect((await loadCommandPermission(request)).state).toBe('deny')
  })

  it('never ends up looser than before when the second step fails', async () => {
    const gateway = fakeGateway({ config: { tools: { exec: { mode: 'full' } } }, approvals: oldApprovals })
    const request = async (method: string, params: any) => {
      if (method === 'exec.approvals.set') throw new Error('offline')
      return gateway.request(method, params)
    }
    await expect(saveCommandMode(request, 'allowlist')).rejects.toThrow('offline')
    expect((await loadCommandPermission(gateway.request)).state).toBe('deny')
  })
})
