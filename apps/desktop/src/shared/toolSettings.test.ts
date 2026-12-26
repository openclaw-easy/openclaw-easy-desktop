import { describe, it, expect } from 'vitest'
import { allowAllTools, readToolLimit, readToolSwitches, setToolSwitch } from './toolSettings'

describe('readToolSwitches', () => {
  it.each([undefined, {}, { tools: { media: { audio: { maxBytes: 1 } } } }])(
    'shows everything on when nothing was switched off: %j',
    (config) => {
      expect(readToolSwitches(config)).toEqual({
        webSearch: true, webFetch: true, image: true, audio: true, video: true, links: true,
      })
    },
  )

  it('shows only what is switched off as off', () => {
    const tools = {
      web: { search: { enabled: false, provider: 'brave' }, fetch: { enabled: true } },
      media: { video: { enabled: false } },
      links: { enabled: false },
    }
    expect(readToolSwitches({ tools })).toEqual({
      webSearch: false, webFetch: true, image: true, audio: true, video: false, links: false,
    })
  })
})

describe('setToolSwitch', () => {
  it('changes one switch and keeps everything next to it', () => {
    const config = { tools: { web: { search: { enabled: true, provider: 'brave' }, fetch: { maxChars: 5 } } } }
    setToolSwitch(config, 'webSearch', false)
    expect(config.tools.web).toEqual({ search: { enabled: false, provider: 'brave' }, fetch: { maxChars: 5 } })
    expect(readToolSwitches(config).webSearch).toBe(false)
  })

  it('works on an empty config', () => {
    const config: any = {}
    setToolSwitch(config, 'links', false)
    setToolSwitch(config, 'audio', false)
    expect(config).toEqual({ tools: { links: { enabled: false }, media: { audio: { enabled: false } } } })
  })
})

describe('readToolLimit', () => {
  it.each([
    [{}, null],
    [{ tools: { profile: 'full' } }, null],
    [{ tools: { allow: [], deny: [] } }, null],
    [{ tools: { profile: 'minimal' } }, 'answersOnly'],
    [{ tools: { profile: 'coding' } }, 'some'],
    [{ tools: { allow: ['group:web'] } }, 'some'],
    [{ tools: { deny: ['browser'] } }, 'some'],
    [{ agents: { entries: { main: {}, work: { tools: { allow: ['read'] } } } } }, 'some'],
    [{ tools: { profile: 'minimal' }, agents: { entries: { main: { tools: { profile: 'coding' } } } } }, 'some'],
  ])('%j → %s', (config, limit) => {
    expect(readToolLimit(config)).toBe(limit)
  })
})

describe('allowAllTools', () => {
  it('removes every limit and keeps the other tool settings', () => {
    const config: any = {
      tools: { profile: 'minimal', allow: ['x'], alsoAllow: ['y'], deny: ['z'], web: { search: { enabled: false } } },
      agents: { entries: { main: { tools: { profile: 'coding', exec: { mode: 'ask' } } }, work: { model: {} } } },
    }
    allowAllTools(config)
    expect(readToolLimit(config)).toBeNull()
    expect(config).toEqual({
      tools: { profile: 'full', web: { search: { enabled: false } } },
      agents: { entries: { main: { tools: { exec: { mode: 'ask' } } }, work: { model: {} } } },
    })
  })
})
