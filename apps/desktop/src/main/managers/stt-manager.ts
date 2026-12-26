import type { AppProviderConfig } from '../../shared/appConfig'
import type { SpeechResult } from '../../shared/speech'

export type SttConfig = NonNullable<AppProviderConfig['stt']>

const TIMEOUT_MS = 30_000
const DEFAULT_LOCAL_ENDPOINT = 'http://127.0.0.1:8000'

/** Google does not detect the language by itself. */
const GOOGLE_LANGUAGES: Record<string, string> = {
  en: 'en-US',
  de: 'de-DE',
  es: 'es-ES',
  pt: 'pt-BR',
  ja: 'ja-JP',
  zh: 'cmn-Hans-CN',
}

/** Null when there is nothing that could turn speech into text. */
export function chooseSpeechService({ stt, byok }: AppProviderConfig, managedServerPort: number | null): SttConfig | null {
  const ownServer = managedServerPort ? `http://127.0.0.1:${managedServerPort}` : undefined
  if (!stt?.provider) {
    const openaiApiKey = byok?.apiKeys?.openai
    if (openaiApiKey) return { provider: 'openai', openaiApiKey }
    return ownServer ? { provider: 'local', localEndpoint: ownServer } : null
  }
  if (stt.provider === 'openai') return stt.openaiApiKey ? stt : null
  if (stt.provider === 'google') return stt.googleApiKey ? stt : null
  // Old settings files call it `ollama`.
  return { ...stt, provider: 'local', localEndpoint: stt.localEndpoint || ownServer || DEFAULT_LOCAL_ENDPOINT }
}

/** Runs in the main process, so that keys stay out of the window. */
export class SttManager {
  async transcribe(audio: Buffer, config: SttConfig, language: string): Promise<SpeechResult> {
    try {
      const response = await this.ask(audio, config, language)
      if (!response.ok) return refusal(response.status, await response.text())
      return { transcript: (await this.words(response, config)).trim() }
    } catch (error) {
      const { name, cause } = error as Error & { cause?: { code?: string } }
      console.error(`[SttManager] ${config.provider} did not answer:`, name, cause?.code ?? '')
      return { problem: 'unreachable' }
    }
  }

  private ask(audio: Buffer, config: SttConfig, language: string): Promise<Response> {
    const signal = AbortSignal.timeout(TIMEOUT_MS)
    if (config.provider === 'google') {
      return fetch(`https://speech.googleapis.com/v1/speech:recognize?key=${config.googleApiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config: {
            encoding: 'WEBM_OPUS',
            sampleRateHertz: 48000,
            languageCode: GOOGLE_LANGUAGES[language] ?? GOOGLE_LANGUAGES.en,
            enableAutomaticPunctuation: true,
          },
          audio: { content: audio.toString('base64') },
        }),
        signal,
      })
    }

    const body = new FormData()
    body.append('file', new Blob([new Uint8Array(audio)], { type: 'audio/webm' }), 'audio.webm')
    if (config.provider === 'openai') {
      body.append('model', 'whisper-1')
      body.append('response_format', 'text')
      const headers = { Authorization: `Bearer ${config.openaiApiKey}` }
      return fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers, body, signal })
    }
    if (config.localModel) body.append('model', config.localModel)
    // Most local servers listen on IPv4 only, and `localhost` means IPv6 first.
    const server = (config.localEndpoint || DEFAULT_LOCAL_ENDPOINT).replace(/\/+$/, '').replace('://localhost', '://127.0.0.1')
    return fetch(`${server}/v1/audio/transcriptions`, { method: 'POST', body, signal })
  }

  private async words(response: Response, { provider }: SttConfig): Promise<string> {
    if (provider === 'openai') return response.text()
    const answer: any = await response.json()
    if (provider === 'local') return answer.text ?? ''
    const parts: any[] = answer.results ?? []
    return parts.map(({ alternatives }) => alternatives?.[0]?.transcript).filter(Boolean).join(' ')
  }
}

function refusal(status: number, body: string): SpeechResult {
  console.error('[SttManager] The speech service refused:', status)
  if (body.includes('SERVICE_DISABLED')) return { problem: 'not-enabled' }
  if (status === 401 || status === 403 || body.includes('API_KEY_INVALID')) return { problem: 'key-refused' }
  return { problem: 'failed', detail: serviceMessage(body) ?? `${status} ${body.slice(0, 200)}` }
}

function serviceMessage(body: string): string | undefined {
  try {
    return JSON.parse(body).error?.message
  } catch {
    return undefined
  }
}
