import { afterEach, describe, expect, it, vi } from 'vitest'
import { chooseSpeechService, SttManager, type SttConfig } from './stt-manager'

const audio = Buffer.from('pretend recording')
const openai: SttConfig = { provider: 'openai', openaiApiKey: 'key-1' }
const google: SttConfig = { provider: 'google', googleApiKey: 'key-2' }
const local: SttConfig = { provider: 'local', localEndpoint: 'http://localhost:9000/' }

/** Lets the service give `answer` and returns what it was asked. */
function serviceAnswers(answer: Response | Error) {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => {
    if (answer instanceof Error) throw answer
    return answer
  })
  vi.stubGlobal('fetch', fetch)
  return () => ({ url: fetch.mock.calls[0][0], init: fetch.mock.calls[0][1] })
}
const transcribe = (config: SttConfig, language = 'en') => new SttManager().transcribe(audio, config, language)

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('turning speech into text', () => {
  it.each([
    ['OpenAI', openai, new Response('  Hello world \n')],
    ['Google', google, Response.json({ results: [{ alternatives: [{ transcript: 'Hello' }] }, { alternatives: [{ transcript: 'world' }] }] })],
    ['a local server', local, Response.json({ text: ' Hello world ' })],
  ])('with %s', async (_name, config, answer) => {
    serviceAnswers(answer)
    expect(await transcribe(config)).toEqual({ transcript: 'Hello world' })
  })

  it('returns no words when Google recognized none', async () => {
    serviceAnswers(Response.json({}))
    expect(await transcribe(google)).toEqual({ transcript: '' })
  })

  it.each([
    ['en', 'en-US'],
    ['de', 'de-DE'],
    ['ja', 'ja-JP'],
    ['zh', 'cmn-Hans-CN'],
  ])('tells Google which language to expect: %s', async (language, expected) => {
    const asked = serviceAnswers(Response.json({}))
    await transcribe(google, language)
    expect(JSON.parse(asked().init.body as string).config.languageCode).toBe(expected)
  })

  it('reaches a local server that listens on IPv4 only', async () => {
    const asked = serviceAnswers(Response.json({ text: '' }))
    await transcribe(local)
    expect(asked().url).toBe('http://127.0.0.1:9000/v1/audio/transcriptions')
  })
})

describe('when speech does not become text', () => {
  it.each([
    ['the key is wrong', openai, new Response('Incorrect API key', { status: 401 }), { problem: 'key-refused' }],
    ['the key may not do this', google, new Response('Forbidden', { status: 403 }), { problem: 'key-refused' }],
    ['Google says the key is wrong', google, new Response('{"error":{"details":[{"reason":"API_KEY_INVALID"}]}}', { status: 400 }), { problem: 'key-refused' }],
    ['Google speech is switched off', google, new Response('SERVICE_DISABLED', { status: 403 }), { problem: 'not-enabled' }],
    ['the service has a problem', openai, new Response('Too many requests', { status: 429 }), { problem: 'failed', detail: '429 Too many requests' }],
    ['there is no connection', local, new TypeError('fetch failed'), { problem: 'unreachable' }],
    ['it takes too long', openai, new DOMException('timed out', 'TimeoutError'), { problem: 'unreachable' }],
  ])('%s', async (_name, config, answer, expected) => {
    serviceAnswers(answer)
    expect(await transcribe(config)).toEqual(expected)
  })

  it('shows the message of the service, not the JSON around it', async () => {
    serviceAnswers(Response.json({ error: { message: 'You exceeded your quota' } }, { status: 429 }))
    expect(await transcribe(openai)).toEqual({ problem: 'failed', detail: 'You exceeded your quota' })
  })
})

describe('which service turns speech into text', () => {
  it.each([
    ['nothing is set up', {}, null, null],
    ['the key for the assistant works for speech too', { byok: { apiKeys: { openai: 'key-1' } } }, null, { provider: 'openai', openaiApiKey: 'key-1' }],
    ['our local server is running', {}, 8123, { provider: 'local', localEndpoint: 'http://127.0.0.1:8123' }],
    ['the user chose one', { stt: google, byok: { apiKeys: { openai: 'key-1' } } }, null, google],
    ['the chosen one has no key', { stt: { provider: 'openai', openaiApiKey: '' } }, null, null],
    ['the user runs a server', { stt: local }, 8123, local],
    ['the user chose our local server', { stt: { provider: 'local' } }, 8123, { provider: 'local', localEndpoint: 'http://127.0.0.1:8123' }],
    ['a very old settings file', { stt: { provider: 'ollama', localEndpoint: 'http://localhost:9000/' } }, null, local],
  ])('%s', (_name, config, port, expected) => {
    expect(chooseSpeechService(config as any, port)).toEqual(expected)
  })
})
