import { mkdtemp, mkdir, readdir, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WeChatConnector } from './wechat-connector'
import { WECHAT_ID, type WeChatLoginEvent } from '../../shared/chatApps'

/** A code as the plugin prints it: 29 modules, `row` repeated. */
const code = (row: string) =>
  ['▄'.repeat(31), ...Array.from({ length: 15 }, () => `█${row.repeat(29).slice(0, 29)}█`)].join('\r\n') + '\r\n'

let stateDir: string
let config: any
let installed: string | undefined
let installs: string[]
let events: WeChatLoginEvent[]
let terminals: Array<ReturnType<typeof fakeTerminal>>
let failInstall: Error | undefined

function fakeTerminal() {
  let data = (_chunk: string) => {}
  let exit = async (_event: { exitCode: number }) => {}
  return {
    written: '',
    killed: false,
    onData: (listener: typeof data) => void (data = listener),
    onExit: (listener: any) => void (exit = listener),
    write(text: string) {
      this.written += text
    },
    kill() {
      this.killed = true
    },
    print: (text: string) => data(text),
    end: (exitCode: number) => exit({ exitCode }),
  }
}

function connector() {
  return new WeChatConnector({
    configManager: {
      loadConfig: async () => config,
      mutateConfig: async (mutate) => (await mutate(config)) !== false,
    },
    run: async (args) => {
      if (args[1] === 'list') return JSON.stringify({ plugins: installed ? [{ id: WECHAT_ID, version: installed }] : [] })
      if (failInstall) throw failInstall
      installs.push(args[2])
      installed = args[2].split('@').at(-1)
      return ''
    },
    openTerminal: async () => {
      terminals.push(fakeTerminal())
      return terminals.at(-1)!
    },
    stateDir,
    notify: (event) => events.push(event),
    log: () => {},
  })
}

const signIn = async (...ids: string[]) => {
  await mkdir(join(stateDir, 'accounts'), { recursive: true })
  await writeFile(join(stateDir, 'accounts.json'), JSON.stringify(ids))
  for (const id of ids) await writeFile(join(stateDir, 'accounts', `${id}.json`), '{}')
}

beforeEach(async () => {
  stateDir = await mkdtemp(join(tmpdir(), 'wechat-'))
  config = {}
  installed = '2.4.10'
  installs = []
  events = []
  terminals = []
  failInstall = undefined
})
afterEach(async () => {
  vi.useRealTimers()
  await rm(stateDir, { recursive: true, force: true })
})

describe('the WeChat plugin', () => {
  it.each([undefined, '2.4.6', '2.4.9'])('is installed or replaced before a login (%s)', async (version) => {
    installed = version
    await connector().login()
    expect(installs).toEqual(['npm:@tencent-weixin/openclaw-weixin@2.4.10'])
    expect(events).toEqual([{ state: 'installing' }])
    expect(terminals).toHaveLength(1)
  })

  it.each(['2.4.10', '2.5.0', '2.10.1'])('stays as it is when it is new enough (%s)', async (version) => {
    installed = version
    await connector().login()
    expect(installs).toEqual([])
    expect(terminals).toHaveLength(1)
  })

  it('tells why it could not be installed', async () => {
    installed = undefined
    failInstall = new Error('no network')
    await connector().login()
    expect(events.at(-1)).toEqual({ state: 'failed', reason: 'no network' })
    expect(terminals).toHaveLength(0)
  })

  it('is updated at start only for people who use WeChat', async () => {
    installed = '2.4.8'
    await connector().updatePlugin()
    expect(installs).toEqual([])
    config = { plugins: { entries: { [WECHAT_ID]: { enabled: true } } } }
    await connector().updatePlugin()
    await connector().updatePlugin()
    expect(installs).toHaveLength(1)
  })

  it('does not stop the start when the update fails', async () => {
    installed = '2.4.8'
    failInstall = new Error('no network')
    config = { plugins: { entries: { [WECHAT_ID]: { enabled: true } } } }
    await expect(connector().updatePlugin()).resolves.toBeUndefined()
  })
})

describe('a WeChat login', () => {
  it('shows each new code and reports success once an account is signed in', async () => {
    await connector().login()
    const [terminal] = terminals
    terminal.print('正在启动...\r\n' + code('█ ').slice(0, 200))
    expect(events).toEqual([])
    terminal.print(code('█ ').slice(200))
    terminal.print('正在等待操作...\r\n')
    expect(events).toHaveLength(1)
    terminal.print('二维码已过期，正在刷新...\r\n' + code('▄ '))
    expect(events).toHaveLength(2)
    const images = events.map((event) => (event as any).image)
    expect(images[0]).toMatch(/^data:image\/svg/)
    expect(images[1]).not.toBe(images[0])

    await signIn('abc-im-bot')
    await terminal.end(0)
    expect(events.at(-1)).toEqual({ state: 'connected' })
  })

  it('asks for the number on the phone, and again when it was wrong', async () => {
    const wechat = connector()
    await wechat.login()
    terminals[0].print('输入手机微信显示的数字，以继续连接：')
    expect(events).toEqual([{ state: 'code', wrong: false }])
    wechat.answer('12; rm')
    wechat.answer('42')
    expect(terminals[0].written).toBe('42\r')
    terminals[0].print('42\r\n❌ 你输入的数字不匹配，请重新输入：')
    expect(events.at(-1)).toEqual({ state: 'code', wrong: true })
  })

  it.each([
    ['the plugin gave up', 1, []],
    ['no account was saved', 0, []],
    ['it failed although an older account exists', 1, ['old']],
  ])('is reported as failed when %s', async (_why, exitCode, ids) => {
    await signIn(...ids)
    await connector().login()
    await terminals[0].end(exitCode)
    expect(events).toEqual([{ state: 'failed' }])
  })

  it('gives up when no code appears', async () => {
    vi.useFakeTimers()
    await connector().login()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(events).toEqual([{ state: 'failed' }])
    expect(terminals[0].killed).toBe(true)
  })

  it('never installs the plugin that the login itself offers', async () => {
    await connector().login()
    terminals[0].print('◆  Install Weixin plugin?\r\n│  ● Download from npm')
    expect(terminals[0].written).toBe('')
    expect(terminals[0].killed).toBe(true)
    expect(events).toEqual([{ state: 'failed' }])
  })

  it('stays open after a code appeared', async () => {
    vi.useFakeTimers()
    await connector().login()
    terminals[0].print(code('█ '))
    await vi.advanceTimersByTimeAsync(300_000)
    expect(events).toHaveLength(1)
    expect(terminals[0].killed).toBe(false)
  })

  it('goes quiet when it is cancelled or replaced', async () => {
    const wechat = connector()
    await wechat.login()
    await wechat.login()
    expect(terminals[0].killed).toBe(true)
    terminals[0].print(code('█ '))
    await terminals[0].end(1)
    expect(events).toEqual([])
    wechat.cancel()
    expect(terminals[1].killed).toBe(true)
    await terminals[1].end(1)
    expect(events).toEqual([])
  })

  it('turns a switched-off channel and plugin on again, and keeps their settings', async () => {
    config = {
      plugins: { entries: { [WECHAT_ID]: { enabled: false, config: { a: 1 } }, other: { enabled: false } } },
      channels: { [WECHAT_ID]: { enabled: false, replyProgressMessages: false } },
    }
    await connector().login()
    expect(config).toEqual({
      plugins: { entries: { [WECHAT_ID]: { enabled: true, config: { a: 1 } }, other: { enabled: false } } },
      channels: { [WECHAT_ID]: { enabled: true, replyProgressMessages: false } },
    })
  })
})

describe('disconnecting WeChat', () => {
  it('forgets the account and keeps the channel off', async () => {
    await signIn('abc-im-bot')
    await writeFile(join(stateDir, 'quotes.sqlite'), '')
    config = { channels: { telegram: { enabled: true } } }
    await connector().disconnect()
    expect(await readdir(stateDir)).toEqual(['quotes.sqlite'])
    expect(config.channels).toEqual({ telegram: { enabled: true }, [WECHAT_ID]: { enabled: false } })
  })

  it('works when nothing was signed in', async () => {
    expect(await connector().disconnect()).toEqual({ success: true })
  })
})
