import { describe, expect, it } from 'vitest'
import { CHAT_APPS, findChatApp, readFields } from './chatApps'

const fields = (id: string, input: Record<string, unknown>) => readFields(findChatApp(id)!, input)

describe('readFields', () => {
  it('accepts values copied with spaces around them', () => {
    expect(fields('slack', { appToken: ' xapp-1\n', botToken: 'xoxb-1 ' })).toEqual({
      values: { appToken: 'xapp-1', botToken: 'xoxb-1' },
      invalid: [],
    })
  })

  it('names the fields that are missing or were mixed up', () => {
    expect(fields('slack', { appToken: 'xoxb-1', botToken: 'xapp-1' }).invalid).toEqual(['appToken', 'botToken'])
    expect(fields('discord', { token: 'd'.repeat(60), serverId: 'My server' }).invalid).toEqual(['serverId'])
    expect(fields('telegram', {}).invalid).toEqual(['botToken'])
  })

  it('uses Feishu unless Lark was chosen, and does not require a name', () => {
    const keys = { appId: 'cli_1', appSecret: 's' }
    expect(fields('feishu', keys)).toMatchObject({ values: { domain: 'feishu', name: '' }, invalid: [] })
    expect(fields('feishu', { ...keys, domain: 'lark' }).values.domain).toBe('lark')
    expect(fields('feishu', { ...keys, domain: 'https://example.org' }).invalid).toEqual(['domain'])
  })

  it('shows its own example as the right shape', () => {
    for (const app of CHAT_APPS) {
      for (const { pattern, example } of app.fields) {
        if (pattern && example) expect(example.replace('…', 'x'.repeat(40)), app.id).toMatch(pattern)
      }
    }
  })
})
