import { describe, it, expect } from 'vitest'
import { chosenModel, hasChosenAI, type AppProviderConfig } from './appConfig'

const openclaw = (model: unknown) => ({ agents: { defaults: { model } } })

describe('whether the user has chosen an AI', () => {
  it.each([
    ['nothing saved yet', null, null, false],
    ['the assistant was started, but nobody chose', {}, { agents: { defaults: {} } }, false],
    ['the model older versions wrote without asking', {}, openclaw({ primary: 'ollama/qwen3:latest', fallbacks: [] }), false],
    ['that same model, chosen on the Models page', { aiProvider: 'local' }, openclaw({ primary: 'ollama/qwen3:latest' }), true],
    ['chosen in this app', { aiProvider: 'byok' }, null, true],
    ['chosen with OpenClaw itself', null, openclaw('anthropic/claude-opus-5'), true],
    ['only for the main assistant', null, { agents: { entries: { main: { model: 'openai/x' } } } }, true],
    ['only for the main assistant, in the older shape', null, { agents: { list: [{ id: 'main', model: 'openai/x' }] } }, true],
  ])('%s', (_, app, config, expected) => expect(hasChosenAI(app as any, config)).toBe(expected))
})

describe('chosenModel', () => {
  it.each([
    [{}, null],
    [{ aiProvider: 'account' }, null],
    [{ aiProvider: 'byok', byok: { provider: 'anthropic', model: 'claude' } }, null],
    [{ aiProvider: 'local', local: { model: 'qwen3:8b' } }, { provider: 'ollama', model: 'qwen3:8b' }],
  ])('%j gives %j', (config, expected) => {
    expect(chosenModel(config as AppProviderConfig)).toEqual(expected)
  })
})
