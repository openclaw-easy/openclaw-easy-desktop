import { createStore, type StoreApi } from 'zustand/vanilla'
import i18n from '../i18n'

export type GatewayStatus =
  /** First attempt, nothing known yet. */
  | 'connecting'
  | 'ready'
  /** The Gateway answered, but asked us to come back in a moment. */
  | 'starting'
  /** The Gateway said it is going down and will be back. */
  | 'restarting'
  | 'offline'

export interface GatewayHello {
  server: { version: string }
  features: { capabilities?: string[] }
  snapshot: { sessionDefaults?: { mainSessionKey: string } }
  policy: {
    maxPayload: number
    tickIntervalMs: number
    attachments?: { maxBytes: number; maxImageBytes: number }
  }
}

export interface GatewayState {
  status: GatewayStatus
  hello: GatewayHello | null
}

export interface DeviceProofRequest {
  clientId: string
  clientMode: string
  role: string
  scopes: string[]
  token: string
  nonce: string
  signedAt?: number
  platform: string
  deviceFamily: string
}

export interface GatewayClientOptions {
  url: () => Promise<string>
  token: () => Promise<string | null | undefined>
  signDevice: (request: DeviceProofRequest) => Promise<object | null | undefined>
  appVersion: () => Promise<string>
  platform: string
  locale: string
  userAgent: string
  retryDelayMs?: (attempt: number) => number
}

interface ErrorShape {
  code: string
  message: string
  details?: { reason?: string; code?: string }
  retryable?: boolean
  retryAfterMs?: number
}

export class GatewayError extends Error {
  readonly code: string
  readonly reason: string | undefined
  readonly detailCode: string | undefined
  readonly retryable: boolean
  readonly retryAfterMs: number | undefined

  constructor(shape: ErrorShape) {
    super(shape.message)
    this.name = 'GatewayError'
    this.code = shape.code
    this.reason = shape.details?.reason
    this.detailCode = shape.details?.code
    this.retryable = shape.retryable === true
    this.retryAfterMs = shape.retryAfterMs
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function isDisconnected(error: unknown): boolean {
  return error instanceof GatewayError && error.code === 'DISCONNECTED'
}

const disconnected = () => new GatewayError({ code: 'DISCONNECTED', message: i18n.t('gateway.notConnected'), retryable: true })

const CLIENT = 'webchat'
const SCOPES = ['operator.read', 'operator.write', 'operator.admin', 'operator.approvals', 'operator.pairing']
const CAPABILITIES = ['approvals', 'session-scoped-stream-deltas', 'tool-events', 'compact-tool-events', 'no-question-input']
const PROTOCOL = 4
const REQUEST_TIMEOUT_MS = 30_000
const LOCAL_CALL_TIMEOUT_MS = 5_000
const RESTART_GRACE_MS = 60_000

type EventHandler = (payload: any) => void
type Pending = { resolve: (payload: any) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }

function withTimeout<T>(promise: Promise<T>): Promise<T | undefined> {
  return Promise.race([
    promise.catch(() => undefined),
    new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), LOCAL_CALL_TIMEOUT_MS)),
  ])
}

/**
 * The app's one connection to the Gateway. It signs in, answers requests,
 * passes events on, and keeps coming back until `stop()`.
 */
export class GatewayClient {
  readonly state: StoreApi<GatewayState> = createStore<GatewayState>(() => ({ status: 'connecting', hello: null }))

  /** Where the Gateway serves files, for example `http://localhost:18789`. */
  httpOrigin = ''

  private socket: WebSocket | null = null
  private running = false
  private attempt = 0
  private requestSeq = 0
  private restartUntil = 0
  private lastFrameAt = 0
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private silenceTimer: ReturnType<typeof setInterval> | null = null
  private readonly pending = new Map<string, Pending>()
  private readonly handlers = new Map<string, Set<EventHandler>>()

  constructor(private readonly options: GatewayClientOptions) {}

  start(): void {
    if (this.running) return
    this.running = true
    this.state.setState({ status: 'connecting', hello: null })
    void this.open()
  }

  stop(): void {
    this.running = false
    this.clearRetry()
    this.release()
    this.state.setState({ status: 'offline', hello: null })
  }

  /** Try again now instead of waiting for the next automatic attempt. */
  reconnect(): void {
    this.running = true
    this.attempt = 0
    this.clearRetry()
    this.release()
    this.state.setState({ status: 'connecting', hello: null })
    void this.open()
  }

  on(event: string, handler: EventHandler): () => void {
    const handlers = this.handlers.get(event) ?? new Set<EventHandler>()
    this.handlers.set(event, handlers.add(handler))
    return () => void handlers.delete(handler)
  }

  request = <T = any>(method: string, params: Record<string, unknown>, options?: { timeoutMs?: number }): Promise<T> => {
    if (this.state.getState().status !== 'ready' || !this.socket) return Promise.reject(disconnected())
    return this.call<T>(this.socket, method, params, options?.timeoutMs)
  }

  private call<T>(socket: WebSocket, method: string, params: unknown, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const id = `req_${++this.requestSeq}`
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new GatewayError({ code: 'TIMEOUT', message: i18n.t('gateway.noAnswer'), retryable: true }))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      try {
        socket.send(JSON.stringify({ type: 'req', id, method, params }))
      } catch {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(disconnected())
      }
    })
  }

  private async open(): Promise<void> {
    const url = await this.options.url()
    if (!this.running || this.socket) return
    this.httpOrigin = new URL(url.replace(/^ws/, 'http')).origin
    const socket = new WebSocket(url)
    this.socket = socket
    socket.onmessage = ({ data }) => {
      if (this.socket !== socket) return
      this.lastFrameAt = Date.now()
      let frame: any
      try {
        frame = JSON.parse(data)
      } catch {
        console.warn('[Gateway] Ignored a frame that is not JSON')
        return
      }
      this.receive(socket, frame)
    }
    socket.onclose = () => this.lost(socket)
  }

  private receive(socket: WebSocket, frame: any): void {
    if (frame.type === 'res') {
      const pending = this.pending.get(frame.id)
      if (!pending) return
      this.pending.delete(frame.id)
      clearTimeout(pending.timer)
      if (frame.ok) pending.resolve(frame.payload)
      else pending.reject(new GatewayError(frame.error))
      return
    }
    if (frame.type !== 'event') return
    if (frame.event === 'connect.challenge') {
      void this.signIn(socket, frame.payload)
      return
    }
    if (frame.event === 'shutdown') {
      const expected = frame.payload?.restartExpectedMs
      this.restartUntil = typeof expected === 'number' ? Date.now() + expected + RESTART_GRACE_MS : 0
    }
    for (const handler of this.handlers.get(frame.event) ?? []) {
      try {
        handler(frame.payload)
      } catch (error) {
        console.error(`[Gateway] Handler for ${frame.event} failed:`, error)
      }
    }
  }

  private async signIn(socket: WebSocket, challenge: { nonce?: string; ts?: number }): Promise<void> {
    const { platform, locale, userAgent } = this.options
    const [token, version] = await Promise.all([
      withTimeout(this.options.token()),
      withTimeout(this.options.appVersion()),
    ])
    const device = await withTimeout(
      this.options.signDevice({
        clientId: CLIENT,
        clientMode: CLIENT,
        role: 'operator',
        scopes: SCOPES,
        token: token ?? '',
        nonce: challenge.nonce ?? '',
        signedAt: challenge.ts,
        platform,
        deviceFamily: '',
      }),
    )
    if (this.socket !== socket) return
    try {
      const hello = await this.call<GatewayHello>(socket, 'connect', {
        minProtocol: PROTOCOL,
        maxProtocol: PROTOCOL,
        client: { id: CLIENT, version: version || 'unknown', platform, mode: CLIENT, instanceId: `desktop-${Date.now()}` },
        role: 'operator',
        scopes: SCOPES,
        caps: CAPABILITIES,
        auth: token ? { token, password: token } : undefined,
        device: device ?? undefined,
        userAgent,
        locale,
      })
      if (this.socket !== socket) return
      this.attempt = 0
      this.restartUntil = 0
      this.watchForSilence(socket, hello.policy.tickIntervalMs)
      this.state.setState({ status: 'ready', hello })
    } catch (error) {
      if (this.socket !== socket) return
      const refusal = error instanceof GatewayError ? error : null
      console.warn('[Gateway] Sign-in refused:', refusal?.code, refusal?.reason)
      this.lost(socket, refusal ?? undefined)
    }
  }

  /** The Gateway sends a tick at least every `tickIntervalMs`; long silence means a dead link. */
  private watchForSilence(socket: WebSocket, tickIntervalMs: number): void {
    this.silenceTimer = setInterval(() => {
      if (Date.now() - this.lastFrameAt > tickIntervalMs * 2.5) this.lost(socket)
    }, tickIntervalMs)
  }

  private lost(socket: WebSocket, refusal?: GatewayError): void {
    if (this.socket !== socket) return
    this.release()
    if (!this.running) return
    const restarting = Date.now() < this.restartUntil
    this.state.setState({
      status: refusal?.retryAfterMs !== undefined ? 'starting' : restarting ? 'restarting' : 'offline',
      hello: null,
    })
    const delay = refusal?.retryAfterMs ?? (this.options.retryDelayMs ?? defaultRetryDelay)(this.attempt++)
    this.clearRetry()
    this.retryTimer = setTimeout(() => void this.open(), delay)
  }

  private release(): void {
    const socket = this.socket
    this.socket = null
    if (this.silenceTimer) clearInterval(this.silenceTimer)
    this.silenceTimer = null
    socket?.close()
    const waiting = [...this.pending.values()]
    this.pending.clear()
    for (const { reject, timer } of waiting) {
      clearTimeout(timer)
      reject(disconnected())
    }
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
  }
}

function defaultRetryDelay(attempt: number): number {
  return Math.min(1000 * 2 ** Math.min(attempt, 5), 30_000)
}
