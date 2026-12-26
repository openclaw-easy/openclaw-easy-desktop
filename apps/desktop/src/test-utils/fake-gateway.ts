import { createHash } from 'crypto'
import { createServer, type Server } from 'http'
import type { AddressInfo, Socket } from 'net'

/**
 * A small stand-in for the OpenClaw Gateway WebSocket. Frames and delivery
 * rules follow `packages/gateway-protocol/src/schema` and `src/gateway`
 * (`server-request-context.ts` for approvals, `client-registry.ts` for text).
 */

type Json = Record<string, any>
type Handler = (params: any, connection: FakeConnection) => unknown

export class FakeRpcError extends Error {
  constructor(readonly shape: { code: string; message: string; details?: Json; retryable?: boolean; retryAfterMs?: number }) {
    super(shape.message)
  }
}

export class FakeConnection {
  connect: Json | null = null
  readonly subscribedKeys = new Set<string>()

  constructor(private readonly socket: Socket) {}

  has(capability: string): boolean {
    return this.connect?.caps?.includes(capability) ?? false
  }

  send(frame: Json): void {
    const body = Buffer.from(JSON.stringify(frame))
    const header =
      body.length < 126
        ? Buffer.from([0x81, body.length])
        : body.length < 65536
          ? Buffer.from([0x81, 126, body.length >> 8, body.length & 0xff])
          : Buffer.concat([Buffer.from([0x81, 127]), uint64(body.length)])
    if (!this.socket.destroyed) this.socket.write(Buffer.concat([header, body]))
  }

  close(code: number): void {
    if (!this.socket.destroyed) this.socket.end(Buffer.from([0x88, 2, code >> 8, code & 0xff]))
  }
}

function uint64(value: number): Buffer {
  const buffer = Buffer.alloc(8)
  buffer.writeBigUInt64BE(BigInt(value))
  return buffer
}

function readFrames(state: { buffer: Buffer }, onFrame: (opcode: number, body: Buffer) => void): void {
  for (;;) {
    const { buffer } = state
    if (buffer.length < 2) return
    let length = buffer[1] & 0x7f
    let offset = 2
    if (length === 126) {
      if (buffer.length < 4) return
      length = buffer.readUInt16BE(2)
      offset = 4
    } else if (length === 127) {
      if (buffer.length < 10) return
      length = Number(buffer.readBigUInt64BE(2))
      offset = 10
    }
    if (buffer.length < offset + 4 + length) return
    const mask = buffer.subarray(offset, offset + 4)
    const body = Buffer.from(buffer.subarray(offset + 4, offset + 4 + length))
    for (let i = 0; i < body.length; i++) body[i] ^= mask[i % 4]
    state.buffer = buffer.subarray(offset + 4 + length)
    onFrame(buffer[0] & 0x0f, body)
  }
}

const APPROVAL_CAPS: Record<string, string[]> = {
  exec: ['approvals', 'exec-approvals'],
  plugin: ['approvals', 'plugin-approvals'],
  openclaw: ['approvals'],
}

export class FakeGateway {
  readonly requests: Array<{ method: string; params: any }> = []
  readonly connections = new Set<FakeConnection>()
  readonly challengeTs = Date.now() - 1234
  policy: Json = {
    maxPayload: 25 * 1024 * 1024,
    maxBufferedBytes: 50 * 1024 * 1024,
    tickIntervalMs: 30_000,
    attachments: { maxBytes: 20 * 1024 * 1024, maxImageBytes: 6 * 1024 * 1024 },
  }
  private readonly handlers = new Map<string, Handler>()
  private server: Server | null = null
  private port = 0

  static async start(): Promise<FakeGateway> {
    const gateway = new FakeGateway()
    await gateway.listen()
    return gateway
  }

  get url(): string {
    return `ws://127.0.0.1:${this.port}/`
  }

  on(method: string, handler: Handler): this {
    this.handlers.set(method, handler)
    return this
  }

  calls(method: string): any[] {
    return this.requests.filter((request) => request.method === method).map((request) => request.params)
  }

  async listen(): Promise<void> {
    const server = createServer()
    server.on('upgrade', (request, socket: Socket) => {
      const accept = createHash('sha1')
        .update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest('base64')
      socket.write(
        `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
      )
      this.accept(socket)
    })
    await new Promise<void>((resolve) => server.listen(this.port, '127.0.0.1', resolve))
    this.port = (server.address() as AddressInfo).port
    this.server = server
  }

  /** Stop listening and cut every connection, like a Gateway that went away. */
  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    if (!server) return
    this.dropConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  dropConnections(code = 1012): void {
    for (const connection of this.connections) connection.close(code)
    this.connections.clear()
  }

  /** Send an event to the connections the real Gateway would pick. */
  event(event: string, payload: Json): void {
    const approval = /^(exec|plugin|openclaw)\.approval\./.exec(event)?.[1]
    for (const connection of this.connections) {
      if (!connection.connect) continue
      if (approval && !APPROVAL_CAPS[approval].some((capability) => connection.has(capability))) continue
      const scopedText = event === 'agent' || (event === 'chat' && payload.state === 'delta')
      if (
        scopedText &&
        connection.has('session-scoped-stream-deltas') &&
        !connection.subscribedKeys.has(payload.sessionKey)
      ) {
        continue
      }
      connection.send({ type: 'event', event, payload })
    }
  }

  private accept(socket: Socket): void {
    const connection = new FakeConnection(socket)
    this.connections.add(connection)
    const state = { buffer: Buffer.alloc(0) }
    socket.on('data', (chunk: Buffer) => {
      state.buffer = Buffer.concat([state.buffer, chunk])
      readFrames(state, (opcode, body) => {
        if (opcode === 8) {
          this.connections.delete(connection)
          connection.close(1000)
        } else if (opcode === 1) {
          void this.receive(connection, JSON.parse(body.toString('utf8')))
        }
      })
    })
    socket.on('close', () => this.connections.delete(connection))
    socket.on('error', () => this.connections.delete(connection))
    connection.send({ type: 'event', event: 'connect.challenge', payload: { nonce: 'nonce-1', ts: this.challengeTs } })
  }

  private async receive(connection: FakeConnection, frame: Json): Promise<void> {
    this.requests.push({ method: frame.method, params: frame.params })
    try {
      const payload = await this.respond(connection, frame)
      connection.send({ type: 'res', id: frame.id, ok: true, payload })
    } catch (error) {
      if (!(error instanceof FakeRpcError)) throw error
      connection.send({ type: 'res', id: frame.id, ok: false, error: error.shape })
      if (frame.method === 'connect') connection.close(1013)
    }
  }

  private async respond(connection: FakeConnection, frame: Json): Promise<unknown> {
    const handler = this.handlers.get(frame.method)
    if (frame.method === 'connect') {
      await handler?.(frame.params, connection)
      connection.connect = frame.params
      return this.hello()
    }
    if (frame.method === 'sessions.messages.subscribe') connection.subscribedKeys.add(frame.params.key)
    if (frame.method === 'sessions.messages.unsubscribe') connection.subscribedKeys.delete(frame.params.key)
    if (handler) return handler(frame.params, connection)
    if (frame.method.startsWith('sessions.messages.')) return { subscribed: true, key: frame.params.key }
    if (frame.method.endsWith('.approval.list')) return []
    throw new FakeRpcError({ code: 'INVALID_REQUEST', message: `unknown method: ${frame.method}` })
  }

  private hello(): Json {
    return {
      type: 'hello-ok',
      protocol: 4,
      server: { version: '2026.12.21', connId: 'conn-1' },
      features: { methods: ['chat.send'], events: ['chat'], capabilities: ['session-scoped-stream-deltas'] },
      snapshot: {
        presence: [],
        health: {},
        stateVersion: { presence: 0, health: 0 },
        uptimeMs: 1,
        sessionDefaults: { defaultAgentId: 'main', mainKey: 'main', mainSessionKey: 'agent:main:main' },
      },
      auth: { role: 'operator', scopes: ['operator.admin'] },
      policy: this.policy,
    }
  }
}

export async function until(condition: () => unknown, message = 'condition was not met'): Promise<void> {
  const deadline = Date.now() + 4000
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(message)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}
