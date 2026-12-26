import { describe, it, expect } from 'vitest'
import { followMemorySearch, memorySearchFor, stopFutileMemorySearch } from './memory-search-provider'

const on = (primary: string, baseUrl = 'https://example.com/v1', search?: object): any => ({
  agents: { defaults: { model: { primary } } },
  models: { providers: { [primary.split('/')[0]]: { baseUrl } } },
  ...(search ? { memory: { search } } : {}),
})
const google = (search?: object) => on('google/gemini', undefined, search)
const openai = (search?: object) => on('openai/gpt-5.5', 'https://api.openai.com/v1', search)

describe('memorySearchFor', () => {
  it.each([
    [on('venice/x'), 'none'],
    [on('openrouter/x/y'), 'none'],
    [on('xai/grok'), 'none'],
    [google(), 'gemini'],
    // ChatGPT's sign-in does not cover it, an own key does.
    [on('openai/gpt@openai:setup-1'), 'none'],
    [on('openai/gpt@openai:default'), undefined],
    [openai(), undefined],
    [on('ollama/llama'), undefined],
    [{}, undefined],
  ])('case %#', (config, expected) => expect(memorySearchFor(config)).toBe(expected))
})

describe('followMemorySearch', () => {
  it('follows a provider switch', () => {
    const config = on('venice/x')
    expect(followMemorySearch(config, undefined)).toBe(true)
    expect(config.memory.search.provider).toBe('none')

    const next = openai({ provider: 'none', extraPaths: ['x'] })
    expect(followMemorySearch(next, 'none')).toBe(true)
    expect(next.memory).toEqual({ search: { extraPaths: ['x'] } })
  })

  it('keeps a model name the user set', () => {
    const config = google({ model: 'own-name' })
    expect(followMemorySearch(config, undefined)).toBe(true)
    expect(config.memory.search).toEqual({ provider: 'gemini', model: 'own-name' })
    config.agents.defaults.model.primary = 'venice/x'
    expect(followMemorySearch(config, 'gemini')).toBe(true)
    expect(config.memory.search).toEqual({ provider: 'none', model: 'own-name' })
  })

  it.each([
    [google({ provider: 'ollama' }), undefined],
    [openai({ provider: 'none' }), undefined],
    [google({ provider: 'none' }), undefined],
    [google({ provider: 'auto' }), undefined],
  ])('keeps a provider somebody chose: case %#', (config, before) => {
    const original = structuredClone(config)
    expect(followMemorySearch(config, before)).toBe(false)
    expect(config).toEqual(original)
  })

  it('writes nothing when there is nothing to set', () => {
    const config = openai()
    expect(followMemorySearch(config, undefined)).toBe(false)
    expect(config).not.toHaveProperty('memory')
  })
})

describe('stopFutileMemorySearch', () => {
  const venice = (more: object = {}) => ({ ...on('venice/x'), ...more })
  const signIn = (mode: string, provider = 'openai') => ({ auth: { profiles: { [`${provider}:${mode}`]: { provider, mode } } } })
  const openAiEntry = (entry: object) => ({ models: { providers: { openai: entry } } })

  it.each([
    [venice()],
    [on('openrouter/x/y')],
    [on('openai/gpt@openai:setup-1')],
    [venice(signIn('oauth'))],
    [venice(signIn('api_key', 'venice'))],
    // Which of the two OpenClaw takes is not certain.
    [venice({ auth: { profiles: { a: { provider: 'openai', mode: 'oauth' }, b: { provider: 'openai', mode: 'api_key' } } } })],
    [venice(openAiEntry({ baseUrl: 'https://api.openai.com/v1', apiKey: '' }))],
    [venice(openAiEntry({ baseUrl: 'http://127.0.0.1:1234/v1', apiKey: 'any' }))],
  ])('searches by keyword when nothing else can work: case %#', (config) => {
    expect(stopFutileMemorySearch(config)).toBe(true)
    expect((config as any).memory.search.provider).toBe('none')
  })

  it.each([
    [venice(signIn('api_key'))],
    [venice(openAiEntry({ baseUrl: 'https://api.openai.com/v1', apiKey: 'test-key' }))],
    [venice({ env: { vars: { OPENAI_API_KEY: 'test-key' } } })],
    [venice({ memory: { search: { remote: { baseUrl: 'https://example.com/v1', apiKey: 'test-key' } } } })],
    [venice({ memory: { search: { provider: 'local' } } })],
    [openai()],
    [on('ollama/llama')],
  ])('leaves a search that can work: case %#', (config) => {
    const original = structuredClone(config)
    expect(stopFutileMemorySearch(config)).toBe(false)
    expect(config).toEqual(original)
  })
})
