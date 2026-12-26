import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { GatewayError } from './gateway-client'
import { SetupRun } from './setup-steps'

const URL = 'https://auth.openai.com/authorize?x=1'

/** A Gateway that plays back `results`; the last one repeats. */
function gateway(results: any[]) {
  const calls: Array<[string, any, any]> = []
  let index = 0
  const request = vi.fn(async (method: string, params: any, options?: any) => {
    calls.push([method, params, options])
    if (method === 'wizard.cancel') return { status: 'cancelled' }
    const result = results[Math.min(index++, results.length - 1)]
    if (result instanceof Error) throw result
    return typeof result === 'function' ? result(params) : result
  })
  const answers = () => calls.filter(([method]) => method === 'wizard.next').map(([, params]) => params.answer)
  return { request, calls, answers }
}

const running = (step?: object) => ({ done: false, status: 'running', ...(step ? { step } : {}) })
const done = (modelRef?: string) => ({ done: true, status: 'done', ...(modelRef ? { modelActivation: { modelRef } } : {}) })

describe('running a sign-in the assistant leads step by step', () => {
  const opened: string[] = []
  const openUrl = (url: string) => void opened.push(url)
  beforeEach(() => {
    vi.useFakeTimers()
    opened.length = 0
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('opens the sign-in page, confirms the note at once and reports the model at the end', async () => {
    const { request, calls, answers } = gateway([
      running(),
      running({ id: 'n1', type: 'note', message: 'Open this page', externalUrl: URL }),
      running({ id: 'p1', type: 'progress', executor: 'gateway', message: 'Testing your AI connection…' }),
      done('openai/gpt-6-astra'),
    ])
    const run = new SetupRun(request, openUrl)
    await run.start('openclaw.setup.auth.start', { authChoice: 'openai-token-sharing' })

    expect(opened).toEqual([URL])
    expect(answers()).toEqual([undefined, { stepId: 'n1' }, undefined])
    expect(run.state.getState()).toEqual({ phase: 'done', modelRef: 'openai/gpt-6-astra' })
    const id = calls[0][1].sessionId
    expect(id).toBeTruthy()
    expect(calls.every(([, params]) => params.sessionId === id)).toBe(true)
  })

  it('gives the user as long as the assistant does', async () => {
    const { request, calls } = gateway([running(), done()])
    await new SetupRun(request, openUrl).start('openclaw.setup.auth.start', {})
    expect(calls[1][2].timeoutMs).toBeGreaterThanOrEqual(25 * 60_000)
  })

  it('shows a code to type on another page', async () => {
    let release!: (value: any) => void
    const { request } = gateway([
      running(),
      running({ id: 'c1', type: 'progress', executor: 'gateway', message: 'Waiting', externalUrl: URL, deviceCode: { code: 'ABCD-1234', expiresInMinutes: 15 } }),
      () => new Promise((resolve) => (release = resolve)),
    ])
    const run = new SetupRun(request, openUrl)
    const finished = run.start('openclaw.setup.auth.start', {})
    await vi.advanceTimersByTimeAsync(0)
    expect(run.state.getState()).toEqual({ phase: 'working', message: 'Waiting', url: URL, code: 'ABCD-1234' })
    release(done())
    await finished
  })

  it('keeps the page and the code on screen while later steps only report progress', async () => {
    let release!: (value: any) => void
    const { request } = gateway([
      running(),
      running({ id: 'n1', type: 'note', externalUrl: URL, deviceCode: { code: 'ABCD-1234' } }),
      running({ id: 'p1', type: 'progress', executor: 'gateway', message: 'Waiting for approval' }),
      () => new Promise((resolve) => (release = resolve)),
    ])
    const run = new SetupRun(request, openUrl)
    const finished = run.start('openclaw.setup.auth.start', {})
    await vi.advanceTimersByTimeAsync(0)
    expect(run.state.getState()).toEqual({ phase: 'working', message: 'Waiting for approval', url: URL, code: 'ABCD-1234' })
    release(done())
    await finished
  })

  it('asks a question and sends the answer', async () => {
    const step = { id: 'q1', type: 'confirm', message: 'Activate this saved sign-in?', executor: 'client' }
    const { request, answers } = gateway([running(), running(step), done('openai/x')])
    const run = new SetupRun(request, openUrl)
    const finished = run.start('openclaw.setup.auth.start', {})
    await vi.advanceTimersByTimeAsync(5_000)
    expect(run.state.getState()).toEqual({ phase: 'ask', step, problem: undefined })
    expect(answers()).toHaveLength(1)

    run.answer(true)
    expect(run.state.getState().phase).toBe('working')
    await finished
    expect(answers()[1]).toEqual({ stepId: 'q1', value: true })
  })

  it('repeats a question with the reason when the answer was not accepted', async () => {
    const step = { id: 'q1', type: 'text', message: 'Workspace', executor: 'client' }
    const { request } = gateway([running(), running(step), { ...running(step), error: 'Not found' }, done()])
    const run = new SetupRun(request, openUrl)
    const finished = run.start('openclaw.setup.auth.start', {})
    await vi.advanceTimersByTimeAsync(0)
    run.answer('nope')
    await vi.advanceTimersByTimeAsync(0)
    expect(run.state.getState()).toEqual({ phase: 'ask', step, problem: 'Not found' })
    run.answer('yes')
    await finished
  })

  it('notices that the browser finished while it still offers to paste the address', async () => {
    const step = { id: 't1', type: 'text', message: 'Paste the address', externalUrl: URL, executor: 'client' }
    const { request, answers } = gateway([running(), running(step), running(step), running(step), done('openai/x')])
    const run = new SetupRun(request, openUrl)
    const finished = run.start('openclaw.setup.auth.start', {})
    await vi.advanceTimersByTimeAsync(1_500)
    expect(run.state.getState().phase).toBe('ask')
    await vi.advanceTimersByTimeAsync(5_000)
    await finished
    expect(run.state.getState().phase).toBe('done')
    expect(answers().every((answer) => answer === undefined)).toBe(true)
    expect(opened).toEqual([URL])
  })

  it('opens web pages only', async () => {
    const { request } = gateway([running(), running({ id: 'n1', type: 'note', externalUrl: 'file:///etc/passwd' }), done()])
    await new SetupRun(request, openUrl).start('openclaw.setup.auth.start', {})
    expect(opened).toEqual([])
  })

  it('says why it failed, and whether the sign-in was refused', async () => {
    const refused = { done: true, status: 'error', error: 'The key was rejected.', activationRejection: { status: 'auth' } }
    const run = new SetupRun(gateway([running(), refused]).request, openUrl)
    await run.start('openclaw.setup.auth.start', {})
    expect(run.state.getState()).toEqual({ phase: 'failed', reason: 'auth', message: 'The key was rejected.' })
  })

  it('recognises that another setup is still running', async () => {
    const busy = new GatewayError({ code: 'UNAVAILABLE', message: 'busy', details: { code: 'SETUP_ADMISSION_BUSY' } })
    const run = new SetupRun(gateway([busy]).request, openUrl)
    await run.start('openclaw.setup.auth.start', {})
    expect(run.state.getState()).toEqual({ phase: 'failed', reason: 'busy', message: 'busy' })
  })

  it('tells the assistant when the user gives up, so the next sign-in can start', async () => {
    const step = { id: 'q1', type: 'confirm', message: 'Sure?', executor: 'client' }
    const { request, calls } = gateway([running(), running(step), done('openai/x')])
    const run = new SetupRun(request, openUrl)
    const finished = run.start('openclaw.setup.auth.start', {})
    await vi.advanceTimersByTimeAsync(0)
    await run.cancel()
    await finished
    expect(calls.at(-1)?.slice(0, 2)).toEqual(['wizard.cancel', { sessionId: calls[0][1].sessionId }])
    expect(run.state.getState()).toEqual({ phase: 'idle' })
  })

  it('cancels a setup whose start was answered only after the user gave up', async () => {
    let release!: (value: any) => void
    const { request, calls } = gateway([() => new Promise((resolve) => (release = resolve))])
    const run = new SetupRun(request, openUrl)
    const finished = run.start('openclaw.setup.auth.start', {})
    await vi.advanceTimersByTimeAsync(0)
    await run.cancel()
    release(running())
    await finished
    expect(calls.filter(([method]) => method === 'wizard.next')).toEqual([])
    expect(calls.at(-1)?.[0]).toBe('wizard.cancel')
    expect(run.state.getState()).toEqual({ phase: 'idle' })
  })

  it('does not start at all when the user gives up at once', async () => {
    const { request, calls } = gateway([running(), done()])
    const run = new SetupRun(request, openUrl)
    const finished = run.start('openclaw.setup.auth.start', {})
    await run.cancel()
    await finished
    expect(calls.filter(([method]) => method !== 'wizard.cancel')).toEqual([])
    expect(run.state.getState()).toEqual({ phase: 'idle' })
  })

  it('has nothing to cancel once it is over', async () => {
    const { request, calls } = gateway([running(), done()])
    const run = new SetupRun(request, openUrl)
    await run.start('openclaw.setup.auth.start', {})
    await run.cancel()
    expect(calls.map(([method]) => method)).not.toContain('wizard.cancel')
  })
})
