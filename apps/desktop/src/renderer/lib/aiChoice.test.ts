import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { AppProviderConfig } from '../../shared/appConfig'
import { GatewayError } from '../gateway/gateway-client'
import { useGatewayStore } from '../stores/gatewayStore'
import { accountFrom, chooseAI } from './aiChoice'

const local: AppProviderConfig = { aiProvider: 'local', local: { model: 'qwen3:8b' } }
const ownKey = (provider: string, model: string, key = 'key-1') =>
  ({ aiProvider: 'byok', byok: { provider, model, apiKeys: { [provider]: key } } }) as AppProviderConfig

describe('choosing what the assistant thinks with', () => {
  let saved: Array<[AppProviderConfig, any]>
  let undone: number
  let calls: Array<[string, any]>
  let handlers: Record<string, (params: any) => any>
  /** The model the running assistant uses. */
  let active: string
  let switchesAfter: number
  let isRunning: boolean

  const request = async (method: string, params: any) => {
    calls.push([method, params])
    return handlers[method](params)
  }
  const choose = async (next: AppProviderConfig, previous: AppProviderConfig = local, connected = true) => {
    const result = chooseAI(connected ? request : null, next, previous)
    await vi.advanceTimersByTimeAsync(30_000)
    return result
  }
  const methods = () => calls.map(([method]) => method)

  beforeEach(() => {
    vi.useFakeTimers()
    saved = []
    undone = 0
    calls = []
    active = 'ollama/qwen3:8b'
    switchesAfter = 1_200
    isRunning = false
    handlers = {
      'config.get': () => ({ config: { agents: { defaults: { model: active }, entries: { main: {}, other: { model: 'x/y' } } } } }),
      'models.authSetApiKey': () => ({}),
      'models.authLogout': () => ({}),
      'agents.list': () => ({ defaultId: 'main', agents: [{ id: 'other', model: { primary: 'x/y' } }, { id: 'main', model: { primary: active } }] }),
      'openclaw.setup.verify': () => ({ ok: true, modelRef: active }),
    }
    vi.stubGlobal('window', {
      electronAPI: {
        getStatus: async () => ({ isRunning }),
        undoChooseAI: async () => {
          undone++
        },
        chooseAI: async (config: AppProviderConfig, options: any) => {
          saved.push([config, options])
          const { byok } = config
          // The assistant notices the changed file a moment later.
          setTimeout(() => {
            if (config.aiProvider === 'account') active = config.account!.model
            else active = config.aiProvider === 'local' ? `ollama/${config.local!.model}` : `${byok?.provider}/${byok?.model}`
          }, switchesAfter)
        },
      },
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    useGatewayStore.setState({ request: null })
  })

  it('stores the key, saves the choice and tries it with a real reply', async () => {
    const next = ownKey('openai', 'gpt-6.2-sol', ' sk-1 ')
    expect(await choose(next)).toEqual({ result: 'works' })
    expect(calls[0]).toEqual(['models.authSetApiKey', { provider: 'openai', apiKey: 'sk-1', profileId: 'openai:default' }])
    expect(saved).toEqual([[next, { keyStored: true }]])
    expect(calls.at(-1)?.[0]).toBe('openclaw.setup.verify')
  })

  it('tests only after the assistant has switched to the new model', async () => {
    let tested = ''
    handlers['openclaw.setup.verify'] = () => ((tested = active), { ok: true })
    await choose(ownKey('openai', 'gpt-6.2-sol'))
    expect(tested).toBe('openai/gpt-6.2-sol')
  })

  it('goes back to what worked when the provider refuses the key', async () => {
    handlers['openclaw.setup.verify'] = () => ({ ok: false, status: 'auth', error: 'Rejected' })
    const before = ownKey('openai', 'gpt-6-luna', 'sk-old')
    expect(await choose(ownKey('openai', 'gpt-6.2-sol', 'sk-typo'), before)).toEqual({ result: 'refused', message: 'Rejected' })
    expect(saved).toHaveLength(1)
    expect(undone).toBe(1)
    expect(calls.filter(([method]) => method === 'models.authSetApiKey').map(([, params]) => params.apiKey)).toEqual(['sk-typo', 'sk-old'])
  })

  it('does not keep a refused choice on a new install either', async () => {
    handlers['openclaw.setup.verify'] = () => ({ ok: false, status: 'auth', error: 'Rejected' })
    expect(await choose(ownKey('openai', 'gpt-6.2-sol'), {})).toEqual({ result: 'refused', message: 'Rejected' })
    expect(undone).toBe(1)
  })

  it.each([
    ['puts the old key back', { openai: 'sk-old' }, ['models.authSetApiKey', { provider: 'openai', apiKey: 'sk-old', profileId: 'openai:default' }]],
    ['removes the refused key when there was none', { google: 'other' }, ['models.authLogout', { provider: 'openai', profileIds: ['openai:default'] }]],
  ])('%s', async (_, apiKeys, call) => {
    handlers['openclaw.setup.verify'] = () => ({ ok: false, status: 'auth', error: 'Rejected' })
    await choose(ownKey('openai', 'gpt-6.2-sol'), { ...local, byok: { provider: 'google', model: 'x', apiKeys } })
    expect(calls.at(-1)).toEqual(call)
  })

  it('still reports the refusal when the old key cannot be stored again', async () => {
    let stored = 0
    handlers['models.authSetApiKey'] = () => {
      if (stored++) throw new GatewayError({ code: 'DISCONNECTED', message: 'gone' })
    }
    handlers['openclaw.setup.verify'] = () => ({ ok: false, status: 'auth', error: 'Rejected' })
    expect(await choose(ownKey('openai', 'gpt-6.2-sol'), ownKey('openai', 'gpt-6-luna'))).toMatchObject({ result: 'refused' })
  })

  it('changes nothing when the key cannot even be stored', async () => {
    handlers['models.authSetApiKey'] = () => {
      throw new GatewayError({ code: 'UNAVAILABLE', message: 'That does not look like an OpenAI API key.' })
    }
    expect(await choose(ownKey('openai', 'gpt-6.2-sol'))).toEqual({ result: 'refused', message: 'That does not look like an OpenAI API key.' })
    expect(saved).toEqual([])
  })

  it('believes a failure only when it happens twice, because the first may be the old model', async () => {
    let first = true
    handlers['openclaw.setup.verify'] = () => {
      if (!first) return { ok: true }
      first = false
      return { ok: false, status: 'auth', error: 'old key' }
    }
    expect(await choose(ownKey('openai', 'gpt-6.2-sol'))).toEqual({ result: 'works' })
  })

  it.each([
    ['works', { ok: true }, { result: 'works' }],
    ['is refused', { ok: false, status: 'auth', error: 'Rejected' }, { result: 'refused', message: 'Rejected' }],
  ])('waits while OpenClaw still applies the new settings, then %s', async (_, reply, expected) => {
    const start = Date.now()
    handlers['openclaw.setup.verify'] = () =>
      Date.now() - start < 12_000 ? { ok: false, status: 'unavailable', error: 'saved but not active yet' } : reply
    expect(await choose(ownKey('openai', 'gpt-6.2-sol'))).toEqual(expected)
  })

  it('says so when the new settings never become active', async () => {
    handlers['openclaw.setup.verify'] = () => ({ ok: false, status: 'unavailable', error: 'saved but not active yet' })
    const result = choose(ownKey('openai', 'gpt-6.2-sol'))
    await vi.advanceTimersByTimeAsync(120_000)
    expect(await result).toEqual({ result: 'problem', status: 'unavailable', message: 'saved but not active yet' })
    expect(undone).toBe(0)
  })

  it.each(['billing', 'rate_limit', 'timeout'])('keeps a choice that only fails with %s, and says so', async (status) => {
    handlers['openclaw.setup.verify'] = () => ({ ok: false, status, error: 'Not now' })
    expect(await choose(ownKey('openai', 'gpt-6.2-sol'))).toEqual({ result: 'problem', status, message: 'Not now' })
    expect(saved).toHaveLength(1)
  })

  it('leaves out that OpenClaw changed no model, because the choice is saved', async () => {
    handlers['openclaw.setup.verify'] = () => ({ ok: false, status: 'timeout', error: 'The check timed out. No default model was changed.' })
    expect(await choose(ownKey('openai', 'gpt-6.2-sol'))).toMatchObject({ result: 'problem', message: 'The check timed out.' })
  })

  it('saves without a test while the assistant is not running', async () => {
    const next = ownKey('openai', 'gpt-6.2-sol')
    expect(await choose(next, local, false)).toEqual({ result: 'saved' })
    expect(saved).toEqual([[next, { keyStored: false }]])
    expect(calls).toEqual([])
  })

  it('waits for the connection when the assistant has only just started', async () => {
    isRunning = true
    setTimeout(() => useGatewayStore.setState({ request }), 5_000)
    expect(await choose(ownKey('openai', 'gpt-6.2-sol'), local, false)).toEqual({ result: 'works' })
    expect(saved[0][1]).toEqual({ keyStored: true })
  })

  it('saves without a test when a running assistant stays out of reach', async () => {
    isRunning = true
    expect(await choose(ownKey('openai', 'gpt-6.2-sol'), local, false)).toEqual({ result: 'saved' })
  })

  it('says at once that the main assistant has a model of its own, and does not test', async () => {
    active = 'ollama/qwen3:8b'
    switchesAfter = 1e9
    handlers['config.get'] = () => ({ config: { agents: { defaults: { model: 'x/y' }, entries: { main: { model: { primary: active } } } } } })
    const start = Date.now()
    let answeredAfter = Infinity
    const result = chooseAI(request, ownKey('openai', 'gpt-6.2-sol'), local).finally(() => (answeredAfter = Date.now() - start))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(await result).toEqual({ result: 'unchanged' })
    expect(answeredAfter).toBeLessThan(1_000)
    expect(methods()).not.toContain('openclaw.setup.verify')
  })

  it('waits for an assistant that takes long to switch', async () => {
    switchesAfter = 20_000
    expect(await choose(ownKey('openai', 'gpt-6.2-sol'))).toEqual({ result: 'works' })
  })

  it('does not claim a test when the assistant never switches', async () => {
    switchesAfter = 1e9
    const result = choose(ownKey('openai', 'gpt-6.2-sol'))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(await result).toEqual({ result: 'saved' })
    expect(methods()).not.toContain('openclaw.setup.verify')
  })

  it('does not call it a failure when the connection drops during the test', async () => {
    handlers['openclaw.setup.verify'] = () => {
      throw new GatewayError({ code: 'DISCONNECTED', message: 'gone' })
    }
    expect(await choose(ownKey('openai', 'gpt-6.2-sol'))).toEqual({ result: 'saved' })
  })

  it('is not fooled by the same model at another provider', async () => {
    active = 'openrouter/gpt-6.2-sol'
    let tested = ''
    handlers['openclaw.setup.verify'] = () => ((tested = active), { ok: true })
    await choose(ownKey('openai', 'gpt-6.2-sol'))
    expect(tested).toBe('openai/gpt-6.2-sol')
  })

  it('gives the assistant time to notice a new key for the model it already uses', async () => {
    active = 'openai/gpt-6.2-sol'
    const start = Date.now()
    let testedAfter = 0
    handlers['openclaw.setup.verify'] = () => ((testedAfter ||= Date.now() - start), { ok: true })
    await choose(ownKey('openai', 'gpt-6.2-sol', 'sk-new'), ownKey('openai', 'gpt-6.2-sol', 'sk-old'))
    expect(testedAfter).toBeGreaterThanOrEqual(2_000)
  })

  it('returns to an account that was used before', async () => {
    const next: AppProviderConfig = {
      aiProvider: 'account',
      account: { signIn: 'openai-token-sharing', name: 'ChatGPT', model: 'openai/gpt-6-astra@openai:setup-1' },
    }
    expect(await choose(next)).toEqual({ result: 'works' })
    expect(methods()).not.toContain('models.authSetApiKey')
  })

  it('compares models without the saved sign-in at the end', async () => {
    const list = handlers['agents.list']
    handlers['agents.list'] = () => {
      const listed = list({})
      listed.agents[1].model.primary += '@openai:default'
      return listed
    }
    expect(await choose(ownKey('openai', 'gpt-6.2-sol'))).toEqual({ result: 'works' })
  })
})

describe('after signing in with an account', () => {
  const account = { signIn: 'openai-token-sharing', name: 'ChatGPT' }
  const read = (agents: object) => accountFrom(async () => ({ config: { agents } }), account)

  it.each([
    ['the default', { defaults: { model: 'openai/a@openai:setup-1' } }],
    ['the main assistant', { defaults: { model: 'x/y' }, entries: { main: { model: { primary: 'openai/a@openai:setup-1' } } } }],
  ])('remembers the model OpenClaw set for %s', async (_, agents) => {
    expect(await read(agents)).toEqual({ ...account, model: 'openai/a@openai:setup-1' })
  })
})
