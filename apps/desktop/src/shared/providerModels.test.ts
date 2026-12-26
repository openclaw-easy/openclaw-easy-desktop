import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import {
  BYOK_PROVIDER_MODELS,
  VENICE_MODELS,
  defaultByokModelId,
} from './providerModels'

describe('BYOK_PROVIDER_MODELS', () => {
  it('offers no direct Anthropic key, which OpenClaw clients may not use', () => {
    expect(Object.keys(BYOK_PROVIDER_MODELS)).toEqual(['google', 'openai', 'openrouter', 'xai', 'venice'])
  })

  it('every BYOK provider has at least one model', () => {
    for (const [provider, cfg] of Object.entries(BYOK_PROVIDER_MODELS)) {
      expect(cfg.models.length, `${provider}: empty model list`).toBeGreaterThan(0)
    }
  })

  it('all model slugs within a provider are unique', () => {
    for (const [provider, cfg] of Object.entries(BYOK_PROVIDER_MODELS)) {
      const ids = cfg.models.map((m) => m.id)
      expect(new Set(ids).size, `${provider}: duplicate model id`).toBe(ids.length)
    }
  })
})

describe("OpenClaw's own catalogs", () => {
  const extension = (id: string, file: string) =>
    JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../openclaw/extensions', id, file), 'utf8'))

  it.each(['google', 'openai', 'openrouter', 'xai', 'ollama'])('are in our build for %s, whose models we leave to the Gateway', (id) => {
    expect(extension(id, 'package.json').openclaw?.build?.bundledDist).not.toBe(false)
  })

  it('agree with what we say about Venice, which is not in our build', () => {
    const known: any[] = extension('venice', 'openclaw.plugin.json').modelCatalog.providers.venice.models
    for (const { name: _, ...model } of VENICE_MODELS) {
      expect(known.find(({ id }) => id === model.id)).toMatchObject(model)
    }
  })

  it.each(['google', 'openai', 'xai', 'venice'])('know every %s model we offer, and none is on its way out', (provider) => {
    const { modelCatalog } = extension(provider, 'openclaw.plugin.json')
    const known = new Map<string, any>(modelCatalog.providers[provider].models.map((m: any) => [m.id, m]))
    for (const { id } of BYOK_PROVIDER_MODELS[provider].models) {
      expect(known.has(id), id).toBe(true)
      expect(known.get(id).status, id).not.toBe('deprecated')
    }
  })
})

describe('defaultByokModelId', () => {
  it('is the first model of the list', () => {
    for (const [provider, { models }] of Object.entries(BYOK_PROVIDER_MODELS)) {
      expect(defaultByokModelId(provider)).toBe(models[0].id)
    }
  })
})
