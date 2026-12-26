import { afterEach, describe, expect, it, vi } from 'vitest'
import { canDeleteAgent, createAgent, deleteAgent } from './agents'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('creating an agent', () => {
  it('is done by the running assistant, which also chooses the ID, and then saves the models', async () => {
    const request = vi.fn(async (_method: string, _params: object) => ({ ok: true, agentId: 'my-helper' }))
    const updateAgent = vi.fn(async () => ({ success: true }))
    vi.stubGlobal('window', { electronAPI: { updateAgent } })
    const models = { model: 'ollama/qwen3:8b', fallbacks: ['google/x'] }
    expect(await createAgent(request, ' My Helper ', models)).toEqual({ agentId: 'my-helper', success: true })
    expect(request.mock.calls[0].slice(0, 2)).toEqual(['agents.create', { name: 'My Helper' }])
    expect(updateAgent).toHaveBeenCalledWith('my-helper', models)
  })

  it.each([
    ['is refused', async () => ({ success: false, error: 'disk full' })],
    ['breaks off', async () => { throw new Error('disk full') }],
  ])('says which agent exists now when saving the models %s', async (_, updateAgent) => {
    vi.stubGlobal('window', { electronAPI: { updateAgent } })
    const request = async () => ({ ok: true, agentId: 'helper' })
    expect(await createAgent(request, 'Helper', { model: 'a/b', fallbacks: [] })).toEqual({ agentId: 'helper', success: false, error: 'disk full' })
  })

  it('saves nothing when the assistant refuses the name', async () => {
    const updateAgent = vi.fn()
    vi.stubGlobal('window', { electronAPI: { updateAgent } })
    const refuse = async () => {
      throw new Error('agent "helper" already exists')
    }
    await expect(createAgent(refuse, 'helper', { model: '', fallbacks: [] })).rejects.toThrow('already exists')
    expect(updateAgent).not.toHaveBeenCalled()
  })
})

describe('deleting an agent', () => {
  it('is done by the running assistant and gets the time it needs', async () => {
    const request = vi.fn(async (_method: string, _params: object, _options?: { timeoutMs?: number }) => ({ ok: true }))
    await deleteAgent(request, 'helper')
    expect(request).toHaveBeenCalledWith('agents.delete', { agentId: 'helper' }, expect.anything())
    expect(request.mock.calls[0][2]?.timeoutMs).toBeGreaterThan(60_000)
  })

  it('is not offered for the agent that the chat page talks to, nor for the last one', () => {
    const both = [{ id: 'main' }, { id: 'helper' }]
    expect(both.filter((agent) => canDeleteAgent(agent, both))).toEqual([{ id: 'helper' }])
    expect(canDeleteAgent({ id: 'helper' }, [{ id: 'helper' }])).toBe(false)
  })
})
