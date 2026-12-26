import { getPrimaryModel, splitModelRef } from '../../shared/modelRef'
import { usesProviderAddress } from './provider-entries'

/**
 * Searching memory by meaning needs an embeddings service. OpenClaw tries
 * OpenAI's unless told otherwise, so with a provider that has none it keeps
 * sending notes to an address that refuses them. `none` searches by keyword.
 */
export function memorySearchForModel(ref: string | undefined): string | undefined {
  const { provider, profile } = splitModelRef(ref) ?? {}
  // Signing in to ChatGPT and the like covers chat only.
  if (profile && profile !== `${provider}:default`) return 'none'
  if (provider === 'google') return 'gemini'
  if (provider === 'venice' || provider === 'openrouter' || provider === 'xai') return 'none'
  return undefined
}

export function memorySearchFor(config: any): string | undefined {
  return memorySearchForModel(getPrimaryModel(config?.agents?.defaults))
}

/** Match the active provider, unless the setting is not what this app set for the `previous` one. */
export function followMemorySearch(config: any, previous: string | undefined): boolean {
  const { provider: current, ...search } = config.memory?.search ?? {}
  const next = memorySearchFor(config)
  if (current === next || (current !== undefined && current !== previous)) return false
  if (next !== undefined) search.provider = next
  config.memory = { ...config.memory, search }
  return true
}

/** At start: searches by keyword when requests to an embeddings service can never succeed. */
export function stopFutileMemorySearch(config: any): boolean {
  if (memorySearchFor(config) !== 'none') return false
  if (config.memory?.search?.remote || hasOpenAiKey(config)) return false
  return followMemorySearch(config, undefined)
}

/** True when OpenClaw's own choice, OpenAI, works next to an active provider that has no embeddings. */
function hasOpenAiKey(config: any): boolean {
  const entry = config.models?.providers?.openai
  if (!usesProviderAddress('openai', entry)) return false
  const signIns: any[] = Object.values(config.auth?.profiles ?? {}).filter((profile: any) => profile?.provider === 'openai')
  if (signIns.length > 0) return signIns.every(({ mode }) => mode === 'api_key')
  return Boolean(entry?.apiKey || config.env?.vars?.OPENAI_API_KEY || config.env?.OPENAI_API_KEY)
}
