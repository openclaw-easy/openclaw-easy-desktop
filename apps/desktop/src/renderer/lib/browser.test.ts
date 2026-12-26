import { describe, it, expect } from 'vitest'
import { loadBrowser, openBrowserToSignIn, setBrowserEnabled } from './browser'

function gateway(status: any, config: any = {}) {
  const calls: any[] = []
  const request = async (method: string, params: any) => {
    calls.push(method === 'browser.request' ? `${params.method} ${params.path}` : method)
    if (method === 'config.get') return { config, hash: 'h1' }
    if (method === 'config.patch') return calls.push(JSON.parse(params.raw), params.baseHash)
    if (params.path === '/start') return calls.push(params.query)
    return params.path === '/' ? status : { ok: true }
  }
  return { request, calls }
}

describe("the assistant's browser", () => {
  it('reports which browser it uses', async () => {
    const { request } = gateway({ detectedBrowser: 'chrome', running: true, headless: true, pid: 1 })
    expect(await loadBrowser(request)).toEqual({ enabled: true, detected: 'chrome' })
  })

  it('does not ask a browser that is switched off', async () => {
    const { request, calls } = gateway({}, { browser: { enabled: false } })
    expect(await loadBrowser(request)).toEqual({ enabled: false })
    expect(calls).toEqual(['config.get'])
  })

  it('changes only its own switch', async () => {
    const { request, calls } = gateway({})
    await setBrowserEnabled(request, false)
    expect(calls).toEqual(['config.get', 'config.patch', { browser: { enabled: false } }, 'h1'])
  })

  it('opens a window a person can see', async () => {
    const { request, calls } = gateway({ running: false, headless: true })
    await openBrowserToSignIn(request)
    expect(calls).toEqual(['GET /', 'POST /start', { headless: false }])
  })

  it('restarts a browser that runs without a window, because start leaves it hidden', async () => {
    const { request, calls } = gateway({ running: true, headless: true })
    await openBrowserToSignIn(request)
    expect(calls).toEqual(['GET /', 'POST /stop', 'POST /start', { headless: false }])
  })

  it('opens a tab in a window that is already there, so that the user can find it', async () => {
    const { request, calls } = gateway({ running: true, headless: false })
    await openBrowserToSignIn(request)
    expect(calls).toEqual(['GET /', 'POST /tabs/open'])
  })
})
