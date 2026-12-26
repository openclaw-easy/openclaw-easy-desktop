import { describe, expect, it } from 'vitest'
import { sendsMessage } from './enterKey'

const press = (key: string, more: object = {}) =>
  sendsMessage({ key, shiftKey: false, altKey: false, nativeEvent: { isComposing: false }, ...more })

describe('sendsMessage', () => {
  it('sends with Enter', () => {
    expect(press('Enter')).toBe(true)
  })

  it('still sends with Cmd+Enter and Ctrl+Enter', () => {
    expect(press('Enter', { metaKey: true })).toBe(true)
    expect(press('Enter', { ctrlKey: true })).toBe(true)
  })

  it('starts a new line with Shift+Enter and Alt+Enter', () => {
    expect(press('Enter', { shiftKey: true })).toBe(false)
    expect(press('Enter', { altKey: true })).toBe(false)
  })

  it('leaves the Enter alone that takes a word from a Chinese or Japanese input method', () => {
    expect(press('Enter', { nativeEvent: { isComposing: true } })).toBe(false)
  })

  it('ignores other keys', () => {
    expect(press('a')).toBe(false)
  })
})
