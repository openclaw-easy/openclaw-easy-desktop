import { getPrimaryModel, splitModelRef, type ModelRef } from './modelRef'
import { BYOK_PROVIDER_MODELS, defaultByokModelId } from './providerModels'

/** Providers the app takes an own key for. */
export type OwnKeyProvider = 'google' | 'openai' | 'openrouter' | 'xai' | 'venice'

/** What the user picked on the AI Provider page, in the app's own settings file. */
export interface AppProviderConfig {
  /** Missing on a new install until the user has chosen. */
  aiProvider?: 'account' | 'byok' | 'local'
  /** Signed in with an account at the provider. OpenClaw keeps the sign-in. */
  account?: {
    /** OpenClaw's name for this kind of sign-in. */
    signIn: string
    name: string
    /** Names the saved sign-in too: `openai/gpt-6-astra@openai:setup-1`. */
    model: string
  }
  byok?: {
    provider: OwnKeyProvider
    model: string
    /** Files from before 2026-06-15 may still hold a key for `anthropic`. */
    apiKeys?: Partial<Record<OwnKeyProvider | 'anthropic', string>>
  }
  local?: { model: string }
  /** Used when the chosen model fails. '' means none; missing means it was never set here. */
  backupModel?: string
  stt?: {
    provider: 'local' | 'openai' | 'google'
    openaiApiKey?: string
    googleApiKey?: string
    localEndpoint?: string
    localModel?: string
  }
  oldRuntimesRemoved?: boolean
  doctorLastRun?: string
}

/** What the user picked, as a provider and model of openclaw.json. */
export function chosenModel(config: AppProviderConfig): ModelRef | null {
  switch (config.aiProvider) {
    case 'account':
      return splitModelRef(config.account?.model)
    case 'byok': {
      const provider = config.byok?.provider
      if (!provider || !BYOK_PROVIDER_MODELS[provider]) return null
      return { provider, model: config.byok?.model || defaultByokModelId(provider) }
    }
    case 'local':
      return { provider: 'ollama', model: config.local?.model || 'llama3.2:3b' }
    default:
      return null
  }
}

/** Until 2026.12.21 the first start wrote this model without asking, and hardly anyone had it. */
const NEVER_CHOSEN = 'ollama/qwen3:latest'

/** The model of the main assistant. `openclaw` is the content of openclaw.json. */
export function mainModel(openclaw: any): string | undefined {
  const agents = openclaw?.agents
  // `list` is the older shape of `entries`.
  const main = agents?.entries?.main ?? agents?.list?.find?.((agent: any) => agent?.id === 'main')
  return getPrimaryModel(main) ?? getPrimaryModel(agents?.defaults)
}

/** False on a new install until the user picks what the assistant thinks with. */
export function hasChosenAI(app: AppProviderConfig | null | undefined, openclaw: any): boolean {
  if (app?.aiProvider) return true
  const model = mainModel(openclaw)
  return model !== undefined && model !== NEVER_CHOSEN
}
