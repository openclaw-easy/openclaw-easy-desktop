import { createStore, type StoreApi } from 'zustand/vanilla'
import type { GatewayRequest } from '../stores/gatewayStore'
import { GatewayError, errorMessage, isDisconnected } from './gateway-client'

/** One thing the assistant wants during a setup, as the Gateway sends it. */
export interface SetupStep {
  id: string
  type: 'note' | 'select' | 'text' | 'confirm' | 'multiselect' | 'progress' | 'action'
  title?: string
  message?: string
  options?: Array<{ value: unknown; label: string; hint?: string }>
  initialValue?: unknown
  placeholder?: string
  sensitive?: boolean
  executor?: 'gateway' | 'client'
  externalUrl?: string
  deviceCode?: { code: string; expiresInMinutes?: number }
}

/** `busy`: another setup is running. Otherwise what OpenClaw says about a refused sign-in, for example `auth` or `billing`. */
export type SetupFailure = 'busy' | 'offline' | 'other' | (string & {})

export type SetupState =
  | { phase: 'idle' }
  | { phase: 'working'; message?: string; url?: string; code?: string }
  | { phase: 'ask'; step: SetupStep; problem?: string }
  | { phase: 'done'; modelRef?: string }
  | { phase: 'failed'; reason: SetupFailure; message: string }

type Answer = { stepId: string; value?: unknown }

/** The Gateway gives a sign-in 25 minutes and ends it itself. */
const STEP_TIMEOUT_MS = 26 * 60_000
const POLL_MS = 1_000

/**
 * A setup that the assistant leads and the user follows, such as signing in to
 * ChatGPT. The assistant runs only one at a time, so whoever starts one must
 * call `cancel()` when the user leaves.
 */
export class SetupRun {
  readonly state: StoreApi<SetupState> = createStore<SetupState>(() => ({ phase: 'idle' }))

  private sessionId: string | null = null
  private openedUrl: string | undefined
  private reply: ((value: unknown) => void) | null = null
  private leave: (() => void) | null = null

  constructor(
    private readonly request: GatewayRequest,
    private readonly openUrl: (url: string) => void,
  ) {}

  async start(method: string, params: Record<string, unknown>): Promise<void> {
    const previous = this.cancel()
    const sessionId = crypto.randomUUID()
    this.sessionId = sessionId
    this.openedUrl = undefined
    this.show({ phase: 'working' })
    try {
      await previous
      if (this.sessionId !== sessionId) return
      const started = await this.request(method, { sessionId, ...params })
      if (this.sessionId !== sessionId) {
        // The first cancel came before there was anything to cancel.
        await this.sendCancel(sessionId)
        return
      }
      await this.follow(sessionId, started)
    } catch (error) {
      if (this.sessionId === sessionId) this.end({ phase: 'failed', reason: reasonOf(error), message: errorMessage(error) })
    }
  }

  answer(value: unknown): void {
    this.reply?.(value)
  }

  async cancel(): Promise<void> {
    const { sessionId } = this
    this.end({ phase: 'idle' })
    this.leave?.()
    if (sessionId) await this.sendCancel(sessionId)
  }

  private async follow(sessionId: string, first: any): Promise<void> {
    let result = first
    while (!result.done) {
      const answer = result.step ? await this.handle(result.step, result.error) : undefined
      if (this.sessionId !== sessionId) return
      result = await this.request('wizard.next', { sessionId, ...(answer ? { answer } : {}) }, { timeoutMs: STEP_TIMEOUT_MS })
      if (this.sessionId !== sessionId) return
    }
    if (result.status === 'done') {
      this.end({ phase: 'done', modelRef: result.modelActivation?.modelRef })
    } else {
      this.end({ phase: 'failed', reason: result.activationRejection?.status ?? 'other', message: result.error ?? '' })
    }
  }

  private async handle(step: SetupStep, problem: string | undefined): Promise<Answer | undefined> {
    this.openPage(step.externalUrl)
    const isSignInNote = step.type === 'note' && Boolean(step.externalUrl || step.deviceCode)
    if (step.type === 'progress' || step.executor === 'gateway' || isSignInNote) {
      const before = this.state.getState()
      const shown = before.phase === 'working' ? before : undefined
      this.show({
        phase: 'working',
        message: step.message,
        url: step.externalUrl ?? shown?.url,
        code: step.deviceCode?.code ?? shown?.code,
      })
      return isSignInNote ? { stepId: step.id } : undefined
    }

    const current = this.state.getState()
    const isRepeated = current.phase === 'ask' && current.step.id === step.id
    if (!isRepeated) this.show({ phase: 'ask', step, problem })
    return this.waitForAnswer(step)
  }

  /** Undefined means "ask the assistant again": the browser may have finished the step meanwhile. */
  private async waitForAnswer(step: SetupStep): Promise<Answer | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const answer = await new Promise<Answer | undefined>((resolve) => {
      this.reply = (value) => {
        this.show({ phase: 'working' })
        resolve({ stepId: step.id, value })
      }
      this.leave = () => resolve(undefined)
      if (step.externalUrl) timer = setTimeout(() => resolve(undefined), POLL_MS)
    })
    clearTimeout(timer)
    this.reply = null
    this.leave = null
    return answer
  }

  private openPage(url: string | undefined): void {
    if (!url || url === this.openedUrl || !/^https?:\/\//i.test(url)) return
    this.openedUrl = url
    this.openUrl(url)
  }

  private show(state: SetupState): void {
    this.state.setState(state, true)
  }

  private end(state: SetupState): void {
    this.sessionId = null
    this.show(state)
  }

  private async sendCancel(sessionId: string): Promise<void> {
    // Fails when the setup is already over, which is what we want.
    await this.request('wizard.cancel', { sessionId }).catch(() => undefined)
  }
}

function reasonOf(error: unknown): SetupFailure {
  if (isDisconnected(error)) return 'offline'
  return error instanceof GatewayError && error.detailCode === 'SETUP_ADMISSION_BUSY' ? 'busy' : 'other'
}
