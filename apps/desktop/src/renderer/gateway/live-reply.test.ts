import { describe, expect, it } from 'vitest'
import { applyDelta, type LiveReply } from './live-reply'

const snapshot = (text: string, runId = 'run-1') => ({
  runId,
  deltaText: text,
  message: { role: 'assistant', content: [{ type: 'text', text }], timestamp: 1 },
})

function play(frames: Parameters<typeof applyDelta>[1][]): LiveReply | null {
  return frames.reduce<LiveReply | null>((live, frame) => applyDelta(live, frame), null)
}

describe('applyDelta', () => {
  it('keeps growing when only the first frame carries the full message', () => {
    const live = play([
      snapshot('The answer'),
      { runId: 'run-1', deltaText: ' is' },
      { runId: 'run-1', deltaText: ' 42.' },
    ])
    expect(live).toEqual({ runId: 'run-1', text: 'The answer is 42.' })
  })

  it('keeps the spaces and line breaks between pieces', () => {
    const live = play([snapshot('One'), { runId: 'run-1', deltaText: '\n\n' }, { runId: 'run-1', deltaText: '- two' }])
    expect(live?.text).toBe('One\n\n- two')
  })

  it('starts over when a frame replaces the text', () => {
    const live = play([snapshot('Draft one'), { runId: 'run-1', deltaText: 'Better draft', replace: true }])
    expect(live?.text).toBe('Better draft')
  })

  it('clears the text when the replacement is empty', () => {
    expect(play([snapshot('Draft'), { runId: 'run-1', deltaText: '', replace: true }])?.text).toBe('')
  })

  it('takes a later full message as the whole text', () => {
    expect(play([snapshot('Hel'), snapshot('Hello there')])?.text).toBe('Hello there')
  })

  it('does not mix the text of two runs', () => {
    expect(play([snapshot('First'), { runId: 'run-2', deltaText: 'Second' }])).toEqual({ runId: 'run-2', text: 'Second' })
  })
})
