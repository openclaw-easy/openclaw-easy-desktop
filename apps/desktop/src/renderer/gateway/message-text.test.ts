import { describe, it, expect } from 'vitest'
import { liveReplyText, messageText } from './message-text'

const answer = (text: string) => messageText({ role: 'assistant', content: [{ type: 'text', text }] })

describe('messageText', () => {
  it('reads every form of content the Gateway sends', () => {
    expect(messageText({ role: 'user', content: '  Hello  ' })).toBe('Hello')
    expect(messageText({ role: 'assistant', text: 'Hello' })).toBe('Hello')
    expect(messageText({ role: 'assistant', content: [{ type: 'text', text: 'One' }, { type: 'image' }, { type: 'output_text', text: 'Two' }] })).toBe('One\nTwo')
    expect(messageText({ role: 'user', content: [{ type: 'input_text', text: 'Hello' }] })).toBe('Hello')
  })

  it('is empty without text', () => {
    for (const message of [null, undefined, { role: 'assistant' }, { role: 'assistant', content: 42 }]) {
      expect(messageText(message)).toBe('')
    }
  })

  it('leaves out what the model thought', () => {
    expect(answer('<thinking>They want a number.</thinking>The answer is 42.')).toBe('The answer is 42.')
    expect(answer('<think>\nUse `x`.\n</think>\n\nDone.')).toBe('Done.')
    expect(answer('<think>a</think>One. <think>b</think>Two.')).toBe('One. Two.')
  })

  it('leaves out tool calls written as text, and marks meant for the model', () => {
    expect(answer('Hello <function_calls><invoke name="test">1</invoke></function_calls>World')).toBe('Hello World')
    expect(answer('<|im_start|><final>Hello</final><|im_end|>')).toBe('Hello')
  })

  it('keeps an answer whose thinking has no end', () => {
    expect(answer('<think>The answer is 42.')).toBe('The answer is 42.')
  })

  it('keeps such tags in code', () => {
    const text = 'Write `<think>` first:\n```xml\n<think>a</think>\n<|im_end|>\n```'
    expect(answer(text)).toBe(text)
  })

  it('keeps what the user wrote', () => {
    expect(messageText({ role: 'user', content: '<think>why?</think> Explain this.' })).toBe('<think>why?</think> Explain this.')
  })

  it('keeps an answer that is JSON', () => {
    for (const json of ['{"results":[1,2]}', '{"disabled":true}', '[{"type":"text","text":"a"},{"type":"image"}]']) {
      expect(answer(json)).toBe(json)
    }
  })

  it('reads answers that OpenClaw stored as JSON', () => {
    const stored = (text: string) => JSON.stringify([{ type: 'output_text', text, annotations: [] }])
    expect(answer(stored('Hello'))).toBe('Hello')
    expect(answer(stored(stored('Hello')))).toBe('Hello')
    expect(answer(`${stored('Hello ')}\n${stored('there')}`)).toBe('Hello there')
  })

  it('says why there is no answer', () => {
    const failed = { role: 'assistant', stopReason: 'error', errorMessage: 'Rate limit exceeded' }
    expect(messageText({ ...failed, content: '' })).toBe('Rate limit exceeded')
    expect(messageText({ ...failed, content: 'Some text' })).toBe('Some text')
  })
})

describe('liveReplyText', () => {
  it('shows nothing while the model is still thinking', () => {
    expect(liveReplyText('<think>They want')).toBe('')
    expect(liveReplyText('<think>They want a number.</think>The ans')).toBe('The ans')
    expect(liveReplyText('One.\n<think>Now two')).toBe('One.')
  })
})
