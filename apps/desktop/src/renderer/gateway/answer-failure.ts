export interface AnswerFailure {
  reason: 'provider-credit' | 'rate-limit' | 'run-failed'
  /** What OpenClaw or the AI service said, in their words. */
  text: string
}

export const FAILURE_TEXTS: Record<AnswerFailure['reason'], string> = {
  'provider-credit': 'chat.providerCreditEmpty',
  'rate-limit': 'chat.rateLimitReached',
  'run-failed': 'chat.runFailed',
}

/** `cause` is OpenClaw's `RunFailureCause` (src/shared/run-failure-notice.ts). */
export function answerFailure(
  said: string | undefined,
  cause: { failoverReason?: string; httpStatus?: number } = {},
): AnswerFailure {
  const text = (said ?? '').replace(/^(?:⚠️\s*)+/, '')
  const unpaid = cause.httpStatus === 402 || cause.failoverReason === 'billing'
  const reason = (): AnswerFailure['reason'] => {
    if (unpaid) return 'provider-credit'
    return cause.failoverReason === 'rate_limit' ? 'rate-limit' : 'run-failed'
  }
  return { reason: reason(), text }
}
