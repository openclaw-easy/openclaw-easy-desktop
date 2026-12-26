import { chosenModel, type AppProviderConfig, type OwnKeyProvider } from '../../shared/appConfig'
import { getPrimaryModel, splitModelRef } from '../../shared/modelRef'
import { errorMessage, isDisconnected } from '../gateway/gateway-client'
import { useGatewayStore, type GatewayRequest } from '../stores/gatewayStore'

export type ChoiceResult =
  /** The assistant answered with it. */
  | { result: 'works' }
  /** Saved, but there was no way to try it now. */
  | { result: 'saved' }
  /** Saved, but the main assistant keeps using a model of its own. */
  | { result: 'unchanged' }
  /** The provider does not accept the sign-in. The previous choice is back, if there was one. */
  | { result: 'refused'; message: string }
  /** Saved, but it does not answer at the moment, for example because of `billing`. */
  | { result: 'problem'; status: string; message: string }

const TEST_TIMEOUT_MS = 150_000
/** The page connects a moment after the assistant has started. */
const CONNECT_TIMEOUT_MS = 20_000
/** Right after its start, the Gateway needs a while before it applies changes. */
const ACTIVE_TIMEOUT_MS = 40_000
const RETRY_MS = 500
const SETTLE_MS = 2_000
/** OpenClaw ends its test results with this, but here the choice is saved before the test. */
const NOTHING_CHANGED = / No default model was changed\.$/

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Saves what the user picked and lets the running assistant try it with a real
 * reply. A choice the provider refuses is taken back, so the assistant keeps
 * answering in the user's chat apps.
 */
export async function chooseAI(
  connected: GatewayRequest | null,
  next: AppProviderConfig,
  previous: AppProviderConfig,
): Promise<ChoiceResult> {
  const request = connected ?? (await connectionOfRunningAssistant())
  try {
    await save(request, next)
  } catch (error) {
    return { result: 'refused', message: errorMessage(error) }
  }
  if (!request) return { result: 'saved' }

  try {
    if (!(await hasSwitched(request, next))) return { result: 'unchanged' }
    let reply = await tryModel(request)
    if (!reply.ok) {
      // The assistant may have answered with its old settings.
      await wait(SETTLE_MS)
      reply = await tryModel(request)
    }
    if (reply.ok) return { result: 'works' }
    if (reply.status !== 'auth') {
      return { result: 'problem', status: reply.status, message: reply.error.replace(NOTHING_CHANGED, '') }
    }
    await takeBack(request, next, previous)
    return { result: 'refused', message: reply.error }
  } catch (error) {
    console.warn('[AI choice] Saved, but not tested:', errorMessage(error))
    return { result: 'saved' }
  }
}

async function connectionOfRunningAssistant(): Promise<GatewayRequest | null> {
  for (let waited = 0; waited < CONNECT_TIMEOUT_MS; waited += RETRY_MS) {
    const { request } = useGatewayStore.getState()
    if (request) return request
    if (!(await window.electronAPI.getStatus()).isRunning) return null
    await wait(RETRY_MS)
  }
  return null
}

/** Asks the main assistant for a real reply, once the saved settings are active. */
async function tryModel(request: GatewayRequest) {
  for (let waited = 0; ; waited += RETRY_MS) {
    const reply = await request('openclaw.setup.verify', {}, { timeoutMs: TEST_TIMEOUT_MS })
    if (reply.ok || reply.status !== 'unavailable' || waited >= ACTIVE_TIMEOUT_MS) return reply
    await wait(RETRY_MS)
  }
}

async function save(request: GatewayRequest | null, config: AppProviderConfig): Promise<void> {
  const { aiProvider, byok } = config
  const keyStored =
    request && aiProvider === 'byok' && byok ? await storeKey(request, byok.provider, byok.apiKeys?.[byok.provider]) : false
  await window.electronAPI.chooseAI(config, { keyStored })
}

async function takeBack(request: GatewayRequest, next: AppProviderConfig, previous: AppProviderConfig): Promise<void> {
  await window.electronAPI.undoChooseAI()
  if (next.aiProvider !== 'byok' || !next.byok) return
  const { provider } = next.byok
  try {
    const hadKey = await storeKey(request, provider, previous.byok?.apiKeys?.[provider])
    if (!hadKey) await request('models.authLogout', { provider, profileIds: [`${provider}:default`] })
  } catch (error) {
    // Nothing uses the refused key any more, so what the user needs to hear is the refusal.
    console.warn('[AI choice] The refused key is still stored:', errorMessage(error))
  }
}

/** False when the main process has to store the key instead. */
async function storeKey(request: GatewayRequest, provider: OwnKeyProvider, key: string | undefined): Promise<boolean> {
  const apiKey = key?.trim()
  if (!apiKey) return false
  try {
    await request('models.authSetApiKey', { provider, apiKey, profileId: `${provider}:default` })
    return true
  } catch (error) {
    if (isDisconnected(error)) return false
    throw error
  }
}

/** Waits until the assistant uses the new model. False when its main agent has a model of its own. */
async function hasSwitched(request: GatewayRequest, next: AppProviderConfig): Promise<boolean> {
  const wanted = chosenModel(next)
  for (let waited = 0; waited <= ACTIVE_TIMEOUT_MS; waited += RETRY_MS) {
    const { agents } = await request('agents.list', {})
    const main = agents.find(({ id }: { id: string }) => id === 'main')
    const current = splitModelRef(getPrimaryModel(main))
    if (current?.provider === wanted?.provider && current?.model === wanted?.model) {
      // A new key for the same model shows no difference here.
      await wait(SETTLE_MS)
      return true
    }
    if (waited === 0) {
      const { config } = await request('config.get', {})
      if (getPrimaryModel(config.agents?.entries?.main)) return false
    }
    await wait(RETRY_MS)
  }
  throw new Error('The assistant has not switched to the new model')
}

/** Sign-ins with an account the user already has. The first two suit most people. */
export const ACCOUNTS = [
  { signIn: 'openai-token-sharing', name: 'ChatGPT', provider: 'openai' },
  { signIn: 'openrouter-oauth', name: 'OpenRouter', provider: 'openrouter' },
  { signIn: 'xai-oauth', name: 'Grok (xAI)', provider: 'xai' },
  { signIn: 'github-copilot', name: 'GitHub Copilot', provider: 'github-copilot' },
] as const

/** What to remember about a finished sign-in. OpenClaw has already tested it and set the model. */
export async function accountFrom(
  request: GatewayRequest,
  { signIn, name }: { signIn: string; name: string },
): Promise<NonNullable<AppProviderConfig['account']>> {
  const { config } = await request('config.get', {})
  const model = getPrimaryModel(config.agents?.entries?.main) ?? getPrimaryModel(config.agents?.defaults)
  if (!model) throw new Error('The assistant did not save a model for this account')
  return { signIn, name, model }
}
