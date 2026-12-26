/**
 * What this app writes under `models.providers` in openclaw.json. An entry
 * says how to reach a provider. Which models it has, and what they can do,
 * is left to the Gateway if it knows that. Entries that someone else wrote
 * stay as they are.
 */

import type { OwnKeyProvider } from '../../shared/appConfig'
import { VENICE_MODELS } from '../../shared/providerModels'

type ProviderEntry = Record<string, any>

/** The connections OpenClaw's own plugins use for these providers. */
const CONNECTIONS: Record<OwnKeyProvider, { baseUrl: string; api: string }> = {
  google: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', api: 'google-generative-ai' },
  openai: { baseUrl: 'https://api.openai.com/v1', api: 'openai-responses' },
  venice: { baseUrl: 'https://api.venice.ai/api/v1', api: 'openai-completions' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', api: 'openai-completions' },
  xai: { baseUrl: 'https://api.x.ai/v1', api: 'openai-responses' },
}

export const BYOK_PROVIDER_IDS = Object.keys(CONNECTIONS) as OwnKeyProvider[]

const OLLAMA_URL = 'http://127.0.0.1:11434'

/** Older versions of this app copied their own model list into every entry, always with these fields and no prices. */
const OLD_ROW_FIELDS = ['contextWindow', 'cost', 'id', 'input', 'maxTokens', 'name', 'reasoning'].join()

function isOldRow(row: any): boolean {
  return (
    Object.keys(row ?? {}).sort().join() === OLD_ROW_FIELDS &&
    (row.id === 'o4-mini' || Object.values(row.cost ?? {}).every((price) => price === 0))
  )
}

/** False when another server is behind a provider's name. */
export function usesProviderAddress(id: string, entry: ProviderEntry | undefined): boolean {
  return !entry?.baseUrl || entry.baseUrl === CONNECTIONS[id as OwnKeyProvider]?.baseUrl
}

export function ownKeyEntry(id: OwnKeyProvider, existing: ProviderEntry | undefined, apiKey: string | undefined): ProviderEntry {
  const entry = existing ? withoutOldRows(id, existing) : { ...CONNECTIONS[id], models: currentRows(id, []) }
  return apiKey ? { ...entry, apiKey } : entry
}

function currentRows(id: OwnKeyProvider, rows: any[]): any[] {
  if (id !== 'venice') return rows.filter((row) => !isOldRow(row))
  const has = (list: any[], row: any) => list.some((other) => other.id === row.id)
  // The old row of a model we no longer offer is all the Gateway knows about it.
  const kept = rows.filter((row) => !isOldRow(row) || !has(VENICE_MODELS, row))
  return [...kept, ...VENICE_MODELS.filter((model) => !has(kept, model))]
}

function withoutOldRows(id: OwnKeyProvider, entry: ProviderEntry): ProviderEntry {
  const rows = Array.isArray(entry.models) ? entry.models : []
  if (entry.baseUrl !== CONNECTIONS[id].baseUrl || !rows.some(isOldRow)) return entry
  const updated: ProviderEntry = { ...entry, ...CONNECTIONS[id], models: currentRows(id, rows) }
  // OpenClaw sends Google's key itself; this copy went stale when the key changed.
  const { 'X-goog-api-key': _, ...headers } = entry.headers ?? {}
  if (Object.keys(headers).length > 0) updated.headers = headers
  else delete updated.headers
  return updated
}

/**
 * Ollama's own connection. Its OpenAI-style address (`/v1`) cannot set the
 * context size, so models ran with 4,096 tokens and lost their instructions.
 */
export function localEntry(existing: ProviderEntry | undefined): ProviderEntry {
  return existing && !isOldLocalEntry(existing)
    ? existing
    : { baseUrl: OLLAMA_URL, api: 'ollama', apiKey: 'ollama-local', models: [] }
}

function isOldLocalEntry({ baseUrl, api, apiKey, models, ...rest }: ProviderEntry): boolean {
  return (
    baseUrl === `${OLLAMA_URL}/v1` &&
    apiKey === 'ollama-local' &&
    (api === undefined || api === 'openai-responses') &&
    Object.keys(rest).length === 0 &&
    Array.isArray(models) &&
    models.every((row) => isOldRow(row) || Object.keys(row ?? {}).sort().join() === 'id,name')
  )
}

/** Brings entries that older versions of this app wrote up to date. Returns whether anything changed. */
export function refreshProviderEntries(config: any): boolean {
  const providers = config.models?.providers
  if (!providers) return false
  const before = JSON.stringify(providers)
  if (providers.ollama) providers.ollama = localEntry(providers.ollama)
  for (const id of BYOK_PROVIDER_IDS) {
    if (providers[id]) providers[id] = withoutOldRows(id, providers[id])
  }
  return JSON.stringify(providers) !== before
}
