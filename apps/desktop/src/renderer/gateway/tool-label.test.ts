import { describe, expect, it } from 'vitest'
import en from '../i18n/locales/en.json'
import { toolLabel, toolLabels } from './tool-label'

const t = (key: string) => key.split('.').reduce((node: any, part) => node?.[part], en) ?? key

describe('tool names', () => {
  it('uses everyday words', () => {
    expect(toolLabel('web_search', t)).toBe('web search')
    expect(toolLabel('sessions_send', t)).toBe('other conversations')
  })

  it('makes an unknown name readable', () => {
    expect(toolLabel('weather_forecast', t)).toBe('weather forecast')
  })

  it('mentions tools of the same kind once', () => {
    expect(toolLabels(['read', 'write', 'web_fetch'], t)).toBe('files, web page')
  })
})
