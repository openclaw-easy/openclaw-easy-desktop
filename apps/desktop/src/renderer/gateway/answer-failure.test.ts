import { describe, expect, it } from 'vitest'
import { answerFailure } from './answer-failure'

describe('why an answer failed', () => {
  it.each([
    ['You exceeded your current quota', { failoverReason: 'billing' }, 'provider-credit'],
    ['Payment required', { httpStatus: 402 }, 'provider-credit'],
    ['Slow down', { failoverReason: 'rate_limit' }, 'rate-limit'],
    ['Too many requests', { failoverReason: 'rate_limit', httpStatus: 429 }, 'rate-limit'],
    ['This request cannot be answered', { failoverReason: 'format' }, 'run-failed'],
  ])('%s', (text, cause, reason) => {
    expect(answerFailure(`⚠️ ⚠️ ${text}`, cause)).toEqual({ reason, text })
  })

  it('is unknown without a cause', () => {
    expect(answerFailure(undefined)).toEqual({ reason: 'run-failed', text: '' })
  })
})
