import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDashboard } from './open-dashboard'

vi.mock('electron', () => ({ shell: {} }))

const LINK = 'http://127.0.0.1:18789/#bootstrapToken=once'
const reply = (extra: object) => JSON.stringify({ ok: true, httpUrl: 'http://127.0.0.1:18789/', ...extra })

let opened: unknown[]
const open = async (url: unknown) => opened.push(url) > 0
const logs = () => vi.mocked(console.error).mock.calls.concat(vi.mocked(console.warn).mock.calls, vi.mocked(console.log).mock.calls)

beforeEach(() => {
  opened = []
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => undefined)
})
afterEach(() => void vi.restoreAllMocks())

describe('openDashboard', () => {
  it('opens the link that works once', async () => {
    const run = vi.fn(async () => `Config warnings:\n${reply({ browserUrl: LINK })}\n`)
    expect(await openDashboard(run, open)).toBe(true)
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0]).toEqual([['dashboard', '--json', '--browser-only'], expect.any(Number)])
    expect(opened).toEqual([LINK])
  })

  it.each([
    ['fails', async () => Promise.reject(new Error("OpenClaw command failed: error: unknown option '--browser-only'"))],
    ['answers in JSON', async () => JSON.stringify({ ok: false, error: { message: 'OpenClaw does not recognize option "--browser-only".' } })],
  ])('still works with an installed OpenClaw that does not know the option and %s', async (_, refuse) => {
    const run = (args: string[]) =>
      args.includes('--browser-only')
        ? refuse()
        : Promise.resolve(reply({ url: 'http://127.0.0.1:18789/#token=shared-secret', browserUrl: LINK }))
    expect(await openDashboard(run, open)).toBe(true)
    expect(opened).toEqual([LINK])
  })

  it.each([
    ['the assistant is not running', async () => JSON.stringify({ ok: false, reason: 'Gateway is not running.' })],
    ['there is no one-time link', async () => reply({ url: 'http://127.0.0.1:18789/#token=shared-secret' })],
    ['the command fails', async () => Promise.reject(new Error('OpenClaw command failed: exit code 1'))],
    ['there is no answer', async () => null],
    ['the answer is not JSON', async () => 'http://127.0.0.1:18789/#token=shared-secret'],
  ])('opens nothing when %s', async (_, run) => {
    expect(await openDashboard(run, open)).toBe(false)
    expect(opened).toEqual([])
  })

  it('never writes a link or token to the log', async () => {
    await openDashboard(async () => reply({ browserUrl: LINK }), open)
    await openDashboard(async () => 'http://127.0.0.1:18789/#token=shared-secret', open)
    expect(JSON.stringify(logs())).not.toMatch(/once|shared-secret/)
  })
})
