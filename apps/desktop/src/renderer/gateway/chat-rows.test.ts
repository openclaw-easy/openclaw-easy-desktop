import { describe, expect, it } from 'vitest'
import { toChatRows } from './chat-rows'

const meta = (id: string, extra: object = {}) => ({ __openclaw: { id, seq: 1, ...extra } })

describe('toChatRows', () => {
  it('shows what the user and the assistant wrote', () => {
    const rows = toChatRows([
      { role: 'user', content: 'Hi', timestamp: 10, idempotencyKey: 'run-1:user', ...meta('a') },
      { role: 'assistant', content: [{ type: 'text', text: 'Hello!' }], timestamp: 20, ...meta('b') },
    ])
    expect(rows).toEqual([
      { kind: 'message', id: 'a', role: 'user', text: 'Hi', media: [], timestamp: 10, runId: 'run-1' },
      { kind: 'message', id: 'b', role: 'assistant', text: 'Hello!', media: [], timestamp: 20 },
    ])
  })

  it('turns raw tool output into one short list of tools', () => {
    const rows = toChatRows([
      { role: 'assistant', content: [{ type: 'toolCall', id: 't1', name: 'web_search', arguments: {} }], ...meta('a') },
      { role: 'toolResult', toolName: 'web_search', toolCallId: 't1', content: [{ type: 'text', text: '{"secret":1}' }], ...meta('b') },
      { role: 'toolResult', toolName: 'web_search', toolCallId: 't2', content: [{ type: 'text', text: 'raw' }], ...meta('c') },
      { role: 'toolResult', toolName: 'exec', toolCallId: 't3', content: [{ type: 'text', text: 'total 48' }], ...meta('d') },
      { role: 'assistant', content: [{ type: 'text', text: 'Done.' }], timestamp: 5, ...meta('e') },
    ])
    expect(rows.map((row) => row.kind)).toEqual(['tools', 'message'])
    expect(rows[0]).toEqual({ kind: 'tools', id: 'b', tools: ['web_search', 'exec'] })
    expect(JSON.stringify(rows)).not.toContain('secret')
  })

  it('shows a divider where the conversation was shortened or started over', () => {
    const rows = toChatRows([
      { role: 'system', content: [{ type: 'text', text: 'Compaction' }], ...meta('a', { kind: 'compaction' }) },
      { role: 'system', content: [{ type: 'text', text: 'Reset' }], ...meta('b', { kind: 'reset' }) },
      { role: 'system', content: 'internal note', ...meta('c') },
    ])
    expect(rows).toEqual([
      { kind: 'divider', id: 'a', reason: 'compaction' },
      { kind: 'divider', id: 'b', reason: 'reset' },
    ])
  })

  it('keeps pictures, sound and files the assistant sent', () => {
    const [row] = toChatRows([
      {
        role: 'assistant',
        timestamp: 1,
        content: [
          { type: 'text', text: 'Here you go' },
          { type: 'image', artifactId: 'img', url: '/api/chat/media/outgoing/x', openUrl: '/x', alt: 'A red boat', mimeType: 'image/png', width: 10, height: 10, sizeBytes: 5 },
          { type: 'audio', artifactId: 'aud', url: '/a', openUrl: '/a', fileName: 'voice.mp3', mimeType: 'audio/mpeg', sizeBytes: 5 },
          { type: 'attachment', attachment: { artifactId: 'doc', url: '/d', kind: 'document', label: 'report.pdf', mimeType: 'application/pdf', sizeBytes: 2048 } },
          { type: 'attachment', attachment: { artifactId: 'song', url: '/s', kind: 'audio', label: 'song.mp3', mimeType: 'audio/mpeg', sizeBytes: 5 } },
          { type: 'attachment_error', attachment: { code: 'not_found', kind: 'document', label: 'lost.csv' } },
        ],
        ...meta('a'),
      },
    ])
    expect(row).toMatchObject({
      kind: 'message',
      text: 'Here you go',
      media: [
        { type: 'image', name: 'A red boat', artifactId: 'img' },
        { type: 'audio', name: 'voice.mp3', artifactId: 'aud' },
        { type: 'file', name: 'report.pdf', artifactId: 'doc', sizeBytes: 2048 },
        { type: 'audio', name: 'song.mp3', artifactId: 'song' },
        { type: 'missing', name: 'lost.csv' },
      ],
    })
  })

  it('keeps an answer that is only a picture', () => {
    const rows = toChatRows([
      { role: 'assistant', content: [{ type: 'image', artifactId: 'img', url: '/x', alt: 'boat', mimeType: 'image/png' }], ...meta('a') },
    ])
    expect(rows).toHaveLength(1)
  })

  it('names the files the user attached', () => {
    const [row] = toChatRows([
      { role: 'user', content: 'Look', ...meta('a', { media: [{ url: 'media://inbound/1', contentType: 'image/jpeg', fileName: 'cat.jpg', sizeBytes: 9 }] }) },
    ])
    expect(row).toMatchObject({ text: 'Look', media: [{ type: 'image', name: 'cat.jpg' }] })
  })

  it('shows why a run failed', () => {
    const rows = toChatRows([
      {
        role: 'custom',
        customType: 'run-failed-before-reply',
        content: 'raw',
        openclawRunError: { runId: 'run-9', summary: '⚠️ The model could not be reached.', cause: { provider: 'openai', failoverReason: 'timeout' } },
        ...meta('a'),
      },
      { role: 'custom', customType: 'session-model-change', content: '', ...meta('b') },
    ])
    expect(rows).toEqual([{ kind: 'failure', id: 'a', runId: 'run-9', reason: 'run-failed', text: 'The model could not be reached.' }])
  })

  it('gives every row its own id even when the Gateway repeats one', () => {
    const rows = toChatRows([
      { role: 'assistant', content: 'one', ...meta('same') },
      { role: 'assistant', content: 'two', ...meta('same') },
      { role: 'assistant', content: 'three', timestamp: 3 },
    ])
    expect(new Set(rows.map((row) => row.id)).size).toBe(3)
  })

  it('gives the same row the same id on every load', () => {
    const history = [{ role: 'assistant', content: 'one', ...meta('x') }, { role: 'assistant', content: 'two', timestamp: 3 }]
    expect(toChatRows(history)).toEqual(toChatRows(history))
  })

  describe('skills and plugins the assistant suggests', () => {
    const skill = {
      type: 'clawhub',
      kind: 'skill',
      id: '@acme/weather',
      skillRef: '@acme/weather',
      registry: 'https://clawhub.ai',
      name: 'Weather',
      description: 'Forecasts',
      installed: false,
      official: true,
    }
    const plugin = { type: 'clawhub', kind: 'plugin', id: 'ch_QG9wZW5jbGF3L3doYXRzYXBw', name: 'WhatsApp', installed: true, official: true, pluginId: 'whatsapp' }
    const say = (role: string, ...content: object[]) => toChatRows([{ role, content, ...meta('a') }])

    it('names each one, so that the user can look at exactly that one', () => {
      expect(say('assistant', skill, plugin, { type: 'text', text: 'This may help.' })).toMatchObject([
        {
          text: 'This may help.',
          offers: [
            { kind: 'skill', id: '@acme/weather', name: 'Weather', installed: false },
            { kind: 'plugin', id: 'whatsapp', name: 'WhatsApp', installed: true },
          ],
        },
      ])
    })

    it('shows a suggestion without any text', () => {
      expect(say('assistant', skill)).toHaveLength(1)
    })

    it('has no id for a plugin OpenClaw does not know', () => {
      expect(say('assistant', { ...plugin, installed: false, pluginId: undefined })).toMatchObject([
        { offers: [{ kind: 'plugin', id: undefined, name: 'WhatsApp', installed: false }] },
      ])
    })

    it('ignores skills without a publisher and suggestions that are not from the assistant', () => {
      expect(say('assistant', { ...skill, skillRef: 'weather' })).toEqual([])
      expect(say('assistant', { ...skill, skillRef: '../../x' })).toEqual([])
      expect(say('user', skill)).toEqual([])
    })
  })
})
