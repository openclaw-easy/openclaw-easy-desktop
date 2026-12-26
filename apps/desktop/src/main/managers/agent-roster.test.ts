import { describe, expect, it } from 'vitest'
import { agentModel } from './agent-roster'

const config = (defaults: unknown, model?: unknown) => ({
  agents: { defaults: { model: defaults }, entries: { helper: model === undefined ? {} : { model } } },
})

describe('agentModel', () => {
  const defaults = { primary: 'openai/a', fallbacks: ['openai/b'] }

  it.each([
    ['its own model, without the fallbacks of the default model', { primary: 'google/x' }, 'google/x', []],
    ['its own model in the short form', 'google/x', 'google/x', []],
    ['its own model and fallbacks', { primary: 'google/x', fallbacks: ['google/y'] }, 'google/x', ['google/y']],
    ['the default model and its own fallbacks', { fallbacks: [] }, 'openai/a', []],
    ['the default model and fallbacks', undefined, 'openai/a', ['openai/b']],
  ])('returns %s', (_what, model, primary, fallbacks) => {
    expect(agentModel(config(defaults, model), 'helper')).toEqual({ primary, fallbacks })
  })

  it('reads a default model in the short form', () => {
    expect(agentModel(config('openai/a'), 'helper')).toEqual({ primary: 'openai/a', fallbacks: [] })
  })

  it('has no model when none is set', () => {
    expect(agentModel({}, 'helper')).toEqual({ primary: undefined, fallbacks: [] })
  })
})
