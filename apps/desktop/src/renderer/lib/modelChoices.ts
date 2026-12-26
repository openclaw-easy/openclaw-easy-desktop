import type { AppProviderConfig, OwnKeyProvider } from '../../shared/appConfig'
import { splitModelRef } from '../../shared/modelRef'
import { BYOK_PROVIDER_MODELS } from '../../shared/providerModels'

export interface ModelChoice {
  /** As in openclaw.json: `provider/model`. */
  ref: string
  name: string
  group: string
}

export const OWN_KEY_PROVIDERS: Record<OwnKeyProvider, { name: string; keyHint: string; keyPage: string }> = {
  google: { name: 'Google', keyHint: 'AIza...', keyPage: 'https://aistudio.google.com/apikey' },
  openai: { name: 'OpenAI', keyHint: 'sk-...', keyPage: 'https://platform.openai.com/api-keys' },
  openrouter: { name: 'OpenRouter', keyHint: 'sk-or-...', keyPage: 'https://openrouter.ai/settings/keys' },
  xai: { name: 'xAI', keyHint: 'xai-...', keyPage: 'https://console.x.ai' },
  venice: { name: 'Venice AI', keyHint: '', keyPage: 'https://venice.ai/settings/api' },
}

export function modelName(ref: string): string {
  const parts = splitModelRef(ref)
  if (!parts) return ref
  const known = BYOK_PROVIDER_MODELS[parts.provider]?.models ?? []
  return known.find(({ id }) => id === parts.model)?.name ?? parts.model
}

/** Everything the user has set up, so that any of it can serve an agent, a chat or as a backup. */
export function modelChoices({ config, localModels }: {
  config: AppProviderConfig | null
  /** Names with the version, e.g. `qwen3:8b`. */
  localModels: string[]
}): ModelChoice[] {
  const account = config?.account ? [{ ref: config.account.model, name: modelName(config.account.model), group: config.account.name }] : []
  const ownKeys = Object.entries(OWN_KEY_PROVIDERS)
    .filter(([provider]) => config?.byok?.apiKeys?.[provider as OwnKeyProvider]?.trim())
    .flatMap(([provider, { name: group }]) =>
      BYOK_PROVIDER_MODELS[provider].models.map(({ id, name }) => ({ ref: `${provider}/${id}`, name, group })),
    )
  const local = localModels.map((id) => ({ ref: `ollama/${id}`, name: id, group: 'Ollama' }))
  return [...account, ...ownKeys, ...local]
}

/** The entry of `choices` for a model as the Gateway reports it, without the saved sign-in. */
export function offeredRef(choices: Array<{ ref: string }>, model: string): string {
  const same = (ref: string) => {
    const parts = splitModelRef(ref)
    return parts !== null && `${parts.provider}/${parts.model}` === model
  }
  return choices.find(({ ref }) => same(ref))?.ref ?? model
}
