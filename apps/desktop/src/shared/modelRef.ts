/**
 * Model choices in openclaw.json. A model reference is `provider/model`; the
 * model part may contain more slashes (`openrouter/openai/gpt-5.5`). It can
 * end with the saved sign-in to use: `openai/gpt-6-astra@openai:setup-1`. A
 * `model` setting is either that text or `{ primary, fallbacks }` (upstream
 * AgentModelSchema).
 */

type ModelHolder = { model?: any; [key: string]: any } | null | undefined

export interface ModelRef {
  provider: string
  model: string
  /** The saved sign-in, if the reference names one. */
  profile?: string
}

/** Names of sign-ins contain a colon, so `gemma@q4_k_m` is only a model. */
const SIGN_IN = /^([^@]+)@([^@]+:.+)$/

export function splitModelRef(ref: unknown): ModelRef | null {
  if (typeof ref !== 'string') return null
  const slash = ref.indexOf('/')
  if (slash <= 0 || slash === ref.length - 1) return null
  const provider = ref.slice(0, slash)
  const model = ref.slice(slash + 1)
  const signIn = SIGN_IN.exec(model)
  return signIn ? { provider, model: signIn[1], profile: signIn[2] } : { provider, model }
}

export function joinModelRef({ provider, model, profile }: ModelRef): string {
  return `${provider}/${model}${profile ? `@${profile}` : ''}`
}

export function getPrimaryModel(holder: ModelHolder): string | undefined {
  const model = holder?.model
  const primary = typeof model === 'string' ? model : model?.primary
  return typeof primary === 'string' && primary !== '' ? primary : undefined
}

/** Changes the main model and leaves the fallbacks as they are. */
export function setPrimaryModel(holder: { model?: any }, primary: string): void {
  const model = holder.model
  if (model && typeof model === 'object') model.primary = primary
  else holder.model = { primary }
}

/** Changes the backup models and leaves the main model as it is. */
export function setFallbackModels(holder: { model?: any }, fallbacks: string[]): void {
  const primary = getPrimaryModel(holder)
  const model = holder.model && typeof holder.model === 'object' ? holder.model : primary ? { primary } : {}
  holder.model = { ...model, fallbacks }
}
