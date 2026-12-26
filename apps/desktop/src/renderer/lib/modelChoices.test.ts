import { describe, it, expect } from 'vitest'
import type { AppProviderConfig } from '../../shared/appConfig'
import { modelChoices, modelName, offeredRef } from './modelChoices'

const nothing = { config: null, localModels: [] }

describe('the models a user can pick', () => {
  it('are none before anything is set up', () => {
    expect(modelChoices(nothing)).toEqual([])
  })

  it('include those of every provider with a key, not only of the chosen one', () => {
    const config: AppProviderConfig = {
      aiProvider: 'byok',
      byok: { provider: 'google', model: 'gemini', apiKeys: { google: 'k', xai: 'k', openai: ' ', anthropic: 'old' } },
    }
    const groups = new Set(modelChoices({ ...nothing, config }).map(({ group }) => group))
    expect([...groups]).toEqual(['Google', 'xAI'])
  })

  it('include the one of the account, and the installed ones', () => {
    const config: AppProviderConfig = {
      aiProvider: 'local',
      account: { signIn: 'openai-token-sharing', name: 'ChatGPT', model: 'openai/gpt-6-astra@openai:setup-1' },
    }
    expect(modelChoices({ config, localModels: ['qwen3:8b'] })).toEqual([
      { ref: 'openai/gpt-6-astra@openai:setup-1', name: 'gpt-6-astra', group: 'ChatGPT' },
      { ref: 'ollama/qwen3:8b', name: 'qwen3:8b', group: 'Ollama' },
    ])
  })
})

describe('the name of a model', () => {
  it.each([
    ['xai/grok-4.7', 'Grok 4.7'],
    ['xai/grok-4.7@xai:default', 'Grok 4.7'],
    ['openai/gpt-6-astra@openai:me@mail.example', 'gpt-6-astra'],
    ['openrouter/some/new-model', 'some/new-model'],
    ['ollama/qwen3:8b', 'qwen3:8b'],
    ['nonsense', 'nonsense'],
  ])('%s is shown as %s', (ref, name) => {
    expect(modelName(ref)).toBe(name)
  })
})

describe('a model the Gateway reports', () => {
  const choices = [{ ref: 'openai/gpt-6-astra@openai:setup-1' }, { ref: 'xai/grok-4.7' }]
  it('is found in the list although the Gateway leaves out the sign-in', () => {
    expect(offeredRef(choices, 'openai/gpt-6-astra')).toBe('openai/gpt-6-astra@openai:setup-1')
    expect(offeredRef(choices, 'xai/grok-4.7')).toBe('xai/grok-4.7')
  })
  it('stays as it is when it is not in the list', () => {
    expect(offeredRef(choices, 'xai/grok-9')).toBe('xai/grok-9')
  })
})
