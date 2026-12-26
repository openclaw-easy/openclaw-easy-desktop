import { describe, expect, it } from 'vitest'
import { commandForLog } from './command-log'

describe('commandForLog', () => {
  it('names the command and its options without their values', () => {
    expect(commandForLog(['channels', 'add', '--channel', 'telegram', '--token', '123:secret'])).toBe('channels add --channel --token')
    expect(commandForLog(['channels', 'add', '--token=123:secret'])).toBe('channels add --token')
  })

  it('leaves out plain values too', () => {
    expect(commandForLog(['config', 'set', 'channels.telegram.botToken', '123:secret'])).toBe('config set …')
  })

  it('does not take a negative number or a message for an option', () => {
    expect(commandForLog(['message', 'send', '--target', '-100200300', '--message', '- call me'])).toBe('message send --target --message')
  })
})
