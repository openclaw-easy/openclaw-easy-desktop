import { RETIRED_MODELS } from '../../shared/providerModels'
import { ensureAgent, listAgents } from './agent-roster'
import { splitModelRef } from '../../shared/modelRef'
import { usesProviderAddress } from './provider-entries'

/** The first models of our old lists, which the old repair fell back to. */
const OLD_REPLACEMENTS = [
  'openai/gpt-5.5-pro',
  'openrouter/anthropic/claude-opus-4.8',
  'google/gemini-3.5-flash',
  'venice/zai-org-glm-5-2',
]

/**
 * Until 2026.12 every save "repaired" models by their name: `gpt-oss:20b` on
 * this computer became a paid OpenAI model. True when `current` is such a result
 * and not what the user picked. Remove once installs older than 2026.12.21
 * no longer upgrade.
 */
export function wasReplacedByOldRepair(chosen: { provider: string; model: string }, current: string | undefined): boolean {
  if (!current || current === `${chosen.provider}/${chosen.model}` || !OLD_REPLACEMENTS.includes(current)) return false
  if (splitModelRef(current)?.provider === chosen.provider && chosen.provider !== 'openrouter') return false
  const name = chosen.model
  if (name.startsWith('gemini')) return chosen.provider !== 'google'
  if (name.startsWith('claude')) return chosen.provider !== 'openrouter'
  return (name.startsWith('gpt') || name.startsWith('o')) && chosen.provider !== 'openai'
}

/**
 * Moves the default, every agent and their backup models off models that a
 * provider has shut down. Returns the ones it found.
 */
export function replaceRetiredModels(config: any): string[] {
  const providers = config.models?.providers ?? {}
  const found = new Set<string>()
  const successor = (ref: any): any => {
    const next = RETIRED_MODELS[ref]
    const provider = splitModelRef(ref)?.provider
    if (!next || !provider || !usesProviderAddress(provider, providers[provider])) return ref
    found.add(ref)
    return next
  }
  const holders = [config.agents?.defaults, ...listAgents(config).map(({ id }) => ensureAgent(config, id))]
  for (const holder of holders) {
    const model = holder?.model
    if (typeof model === 'string') holder.model = successor(model)
    else if (model && typeof model === 'object') {
      if (model.primary) model.primary = successor(model.primary)
      if (Array.isArray(model.fallbacks)) model.fallbacks = model.fallbacks.map(successor)
    }
  }
  return [...found]
}
