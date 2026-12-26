import { describe, expect, it } from 'vitest'
import { SpeechTurn } from './speechTurn'

const LOUD = 0.05
const QUIET = 0.001

/** Feeds one loudness value every 100 ms and returns the first result that ends the turn. */
function listen(loudness: (ms: number) => number, limit = 200_000) {
  const turn = new SpeechTurn(0)
  for (let ms = 0; ms <= limit; ms += 100) {
    const state = turn.next(ms, loudness(ms))
    if (state !== 'listening') return { state, ms, heard: turn.heard }
  }
  return { state: 'listening' }
}

describe('when a spoken message is over', () => {
  it('ends soon after the last word', () => {
    expect(listen((ms) => (ms > 3_000 && ms <= 6_000 ? LOUD : QUIET))).toEqual({ state: 'done', ms: 7_500, heard: true })
  })

  it('does not end in a short pause between words', () => {
    const words = (ms: number) => (ms % 2_000 < 700 && ms < 20_000 ? LOUD : QUIET)
    expect(listen(words).ms).toBeGreaterThan(18_000)
  })

  it('gives up when nobody speaks, and knows there is nothing worth sending', () => {
    expect(listen(() => QUIET)).toEqual({ state: 'done', ms: 10_000, heard: false })
  })

  it('ends at some point even if it never gets quiet', () => {
    expect(listen(() => LOUD)).toEqual({ state: 'done', ms: 120_000, heard: true })
  })
})
