import { describe, it, expect } from 'vitest'
import { loadWebSearch, setUpDuckDuckGo } from './webSearch'

const duck = { id: 'duckduckgo', installed: false, available: false }

function gateway(status: object) {
  const calls: any[] = []
  const request = async (method: string, params: any) => {
    calls.push([method, method === 'config.patch' ? JSON.parse(params.raw) : params])
    return method === 'webSearch.status' ? { enabled: true, model: { runtime: 'openclaw' }, providers: [duck], ...status } : { hash: 'h' }
  }
  return { request, calls }
}
const load = (route: object, over: object = {}) => loadWebSearch(gateway({ route, ...over }).request)

describe('which web search the assistant uses', () => {
  it.each([
    ['a search service', { kind: 'managed', label: 'Brave Search' }, { state: 'works', name: 'Brave Search' }],
    ['the AI model itself', { kind: 'native', label: 'Native web search' }, { state: 'model' }],
    ['nothing', { kind: 'unavailable', label: 'No search provider available' }, { state: 'missing' }],
    ['a service that has a problem', { kind: 'managed', label: 'Brave Search', reason: 'no key' }, { state: 'problem', name: 'Brave Search', reason: 'no key' }],
    ['switched off', { kind: 'disabled', label: 'Search disabled' }, { state: 'unknown' }],
    ['an outside runtime decides', { kind: 'external', label: 'Codex controls search' }, { state: 'unknown' }],
  ])('%s', async (_name, route, expected) => {
    expect(await load(route)).toEqual(expected)
  })

  it('does not claim that search is missing while the model list is still loading', async () => {
    expect(await load({ kind: 'unavailable' }, { model: { runtime: 'unknown' } })).toEqual({ state: 'unknown' })
  })
})

describe('setting up DuckDuckGo', () => {
  const select = ['config.patch', { tools: { web: { search: { provider: 'duckduckgo' } } } }]

  it('installs it and selects it, because the Gateway never picks it by itself', async () => {
    const { request, calls } = gateway({})
    await setUpDuckDuckGo(request)
    expect(calls.filter(([method]) => /install|patch/.test(method))).toEqual([
      ['plugins.install', { source: 'official', pluginId: 'duckduckgo' }],
      select,
    ])
  })

  it('switches it on again when it is installed but off', async () => {
    const { request, calls } = gateway({ providers: [{ ...duck, installed: true }] })
    await setUpDuckDuckGo(request)
    expect(calls.filter(([method]) => /plugins|patch/.test(method))).toEqual([
      ['plugins.setEnabled', { pluginId: 'duckduckgo', enabled: true }],
      select,
    ])
  })
})
