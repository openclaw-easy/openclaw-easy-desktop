/**
 * The models our pickers offer. `openclaw.json` gets a list for Venice only:
 * for the other providers the Gateway knows the models itself, and it
 * accepts many more than these.
 */

export interface ModelSpec {
  id: string
  name: string
  reasoning: boolean
  input: string[]
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number }
  contextWindow: number
  maxTokens: number
  compat?: { supportsUsageInStreaming: boolean }
}

const veniceModel = (
  id: string,
  name: string,
  reasoning: boolean,
  input: string[],
  [inputPrice, outputPrice, cacheRead, cacheWrite]: [number, number, number, number],
  contextWindow: number,
  maxTokens: number,
): ModelSpec => ({
  id,
  name,
  reasoning,
  input,
  cost: { input: inputPrice, output: outputPrice, cacheRead, cacheWrite },
  contextWindow,
  maxTokens,
  compat: { supportsUsageInStreaming: false },
})

/**
 * OpenClaw's Venice plugin is a separate download and not part of our build
 * (`bundledDist: false`). Without these details the Gateway would send no
 * pictures and assume the wrong context size.
 */
export const VENICE_MODELS: ModelSpec[] = [
  veniceModel('zai-org-glm-5-2', 'GLM 5.2', true, ['text'], [1.4, 4.4, 0.26, 0], 1_000_000, 131_072),
  veniceModel('grok-4-5', 'Grok 4.5', true, ['text', 'image'], [2.27, 6.8, 0.34, 0], 500_000, 32_000),
  veniceModel('qwen-3-7-plus', 'Qwen 3.7 Plus', true, ['text', 'image'], [0.5, 2, 0.05, 0.625], 1_000_000, 65_536),
  veniceModel('qwen-3-7-max', 'Qwen 3.7 Max', true, ['text', 'image'], [2.7, 8.05, 0.27, 3.35], 1_000_000, 65_536),
  veniceModel('claude-opus-5', 'Claude Opus 5', true, ['text', 'image'], [6, 30, 0.6, 7.5], 1_000_000, 128_000),
  veniceModel('openai-gpt-56-sol', 'GPT-5.6 Sol', true, ['text', 'image'], [6.25, 37.5, 0.625, 7.8125], 1_000_000, 128_000),
  veniceModel('kimi-k2-6', 'Kimi K2.6', true, ['text', 'image'], [0.75, 3.5, 0.16, 0], 256_000, 65_536),
  veniceModel('google-gemma-4-31b-it', 'Gemma 4 31B', true, ['text', 'image'], [0.12, 0.36, 0.09, 0], 256_000, 8_192),
  veniceModel('qwen3-coder-480b-a35b-instruct-turbo', 'Qwen3 Coder 480B Turbo', false, ['text'], [0.35, 1.5, 0.04, 0], 256_000, 65_536),
  veniceModel('qwen3-vl-235b-a22b', 'Qwen3 VL 235B', false, ['text', 'image'], [0.21, 1.9, 0.1, 0], 128_000, 16_384),
]

// ---------------------------------------------------------------------------
// Models for an own key
// ---------------------------------------------------------------------------
// The first one is what a new user starts with, so pick a good model at a
// moderate price. Take ids and names from `modelCatalog` in
// extensions/<provider>/openclaw.plugin.json; a test checks that they are
// there and not deprecated. OpenRouter's are not in a catalog: take them from
// https://openrouter.ai/api/v1/models, only those with `tools` in
// `supported_parameters` (last checked on 2026-12-26).
//
// Left out: nano models, because OpenAI rejects most of the assistant's tools
// for them, and direct Anthropic keys, which OpenClaw clients may not use.
// Claude is available through OpenRouter. Also left out: providers whose
// plugin is not in our build (`bundledDist: false`), such as DeepSeek and
// Mistral. OpenRouter has them.
export const BYOK_PROVIDER_MODELS: Record<string, { models: Array<Pick<ModelSpec, 'id' | 'name'>> }> = {
  google: { models: [
    { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' },
    { id: 'gemini-4-carbon', name: 'Gemini Carbon' },
    { id: 'gemini-4-neon', name: 'Gemini Neon' },
    { id: 'gemini-helium', name: 'Gemini Helium' },
    { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite' },
  ] },
  openai: { models: [
    { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol' },
    { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra' },
    { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra' },
    { id: 'gpt-6-luna', name: 'GPT-6 Luna' },
  ] },
  openrouter: { models: [
    { id: 'auto', name: 'Auto' },
    { id: 'anthropic/claude-opus-5.6', name: 'Claude Opus 5.6' },
    { id: 'anthropic/claude-sonnet-5.6', name: 'Claude Sonnet 5.6' },
    { id: 'anthropic/claude-haiku-5.5', name: 'Claude Haiku 5.5' },
    { id: 'anthropic/claude-fable-5.2', name: 'Claude Fable 5.2' },
    { id: 'openai/gpt-6.3-astra', name: 'GPT-6.3 Astra' },
    { id: 'openai/gpt-6.2-sol', name: 'GPT-6.2 Sol' },
    { id: 'openai/gpt-6-luna', name: 'GPT-6 Luna' },
    { id: 'google/gemini-4-carbon', name: 'Gemini 4 Carbon' },
    { id: 'google/gemini-helium', name: 'Gemini Helium' },
    { id: 'google/gemini-3.8-flash', name: 'Gemini 3.8 Flash' },
    { id: 'x-ai/grok-4.7', name: 'Grok 4.7' },
    { id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' },
    { id: 'qwen/qwen4-max', name: 'Qwen4 Max' },
    { id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi K3.1 Pro' },
    { id: 'z-ai/glm-5.4', name: 'GLM 5.4' },
    { id: 'mistralai/mistral-large-4-0', name: 'Mistral Large 4' },
  ] },
  xai: { models: [
    { id: 'grok-4.7', name: 'Grok 4.7' },
    { id: 'grok-4.3', name: 'Grok 4.3' },
  ] },
  venice: { models: VENICE_MODELS },
}

/** Models a provider no longer has under that name. Every request to them fails. */
export const RETIRED_MODELS: Record<string, string> = {
  // Shut down by OpenAI on 2026-10-23; the successor costs about the same.
  'openai/o4-mini': 'openai/gpt-6.1-terra',
  // The same model; OpenRouter lists it only as a preview.
  'openrouter/google/gemini-3.1-pro': 'openrouter/google/gemini-3.1-pro-preview',
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function defaultByokModelId(provider: string): string {
  return (BYOK_PROVIDER_MODELS[provider] ?? BYOK_PROVIDER_MODELS.openai).models[0].id
}
