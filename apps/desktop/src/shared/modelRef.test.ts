import { describe, it, expect } from 'vitest'
import { getPrimaryModel, splitModelRef } from './modelRef'

describe('splitModelRef', () => {
  it.each([
    ['openai/gpt-6.2-sol', { provider: 'openai', model: 'gpt-6.2-sol' }],
    ['openrouter/anthropic/claude-opus-4.8', { provider: 'openrouter', model: 'anthropic/claude-opus-4.8' }],
    ['ollama/qwen3:8b', { provider: 'ollama', model: 'qwen3:8b' }],
    ['openai/gpt-6-astra@openai:setup-1', { provider: 'openai', model: 'gpt-6-astra', profile: 'openai:setup-1' }],
    ['openai/gpt-6-astra@openai:me@mail.example', { provider: 'openai', model: 'gpt-6-astra', profile: 'openai:me@mail.example' }],
    ['ollama/qwen3:8b@ollama:default', { provider: 'ollama', model: 'qwen3:8b', profile: 'ollama:default' }],
    // An "@" that belongs to the name of the model.
    ['google/claude@20260401', { provider: 'google', model: 'claude@20260401' }],
    ['lmstudio/gemma@q4_k_m', { provider: 'lmstudio', model: 'gemma@q4_k_m' }],
    ['cloudflare/@cf/meta/llama', { provider: 'cloudflare', model: '@cf/meta/llama' }],
  ])('%s', (ref, expected) => expect(splitModelRef(ref)).toEqual(expected))

  it.each([undefined, null, {}, '', 'gpt', '/x', 'x/'])('%j is not one', (ref) => expect(splitModelRef(ref)).toBeNull())
})

describe('getPrimaryModel', () => {
  it('reads both ways of writing it', () => {
    expect(getPrimaryModel({ model: 'openai/a' })).toBe('openai/a')
    expect(getPrimaryModel({ model: { primary: 'openai/a', fallbacks: [] } })).toBe('openai/a')
    expect(getPrimaryModel({ model: { fallbacks: [] } })).toBeUndefined()
    expect(getPrimaryModel(undefined)).toBeUndefined()
  })
})
