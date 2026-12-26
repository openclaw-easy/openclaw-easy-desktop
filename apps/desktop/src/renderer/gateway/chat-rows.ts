import { answerFailure, type AnswerFailure } from './answer-failure'
import { messageText } from './message-text'

export interface ChatMedia {
  type: 'image' | 'audio' | 'video' | 'file' | 'missing'
  name: string
  mimeType?: string
  sizeBytes?: number
  /** Fetch it with `artifacts.download`. */
  artifactId?: string
  /** Already here, for example a picture the user just attached. */
  dataUrl?: string
}

/** A skill or plugin the assistant suggests. The user decides whether to install it. */
export interface ChatOffer {
  kind: 'skill' | 'plugin'
  /** `@publisher/name` of a skill, or the id of a plugin in OpenClaw's own catalog. */
  id?: string
  name: string
  installed: boolean
}

export type ChatRow =
  | {
      kind: 'message'
      id: string
      role: 'user' | 'assistant'
      text: string
      media: ChatMedia[]
      offers?: ChatOffer[]
      timestamp?: number
      /** Set on the user's own messages: the send that produced this row. */
      runId?: string
    }
  | { kind: 'tools'; id: string; tools: string[] }
  | { kind: 'divider'; id: string; reason: 'compaction' | 'reset' }
  | ({ kind: 'failure'; id: string; runId: string } & AnswerFailure)

function mediaType(mimeType: string | undefined): ChatMedia['type'] {
  return (['image', 'audio', 'video'] as const).find((kind) => mimeType?.startsWith(`${kind}/`)) ?? 'file'
}

function mediaFromBlock(block: any): ChatMedia[] {
  const { type } = block ?? {}
  if (type === 'image' || type === 'audio' || type === 'video') {
    const dataUrl =
      typeof block.data === 'string' && typeof block.mimeType === 'string'
        ? `data:${block.mimeType};base64,${block.data}`
        : undefined
    return [
      {
        type,
        name: block.alt || block.fileName || '',
        mimeType: block.mimeType,
        sizeBytes: block.sizeBytes,
        artifactId: block.artifactId,
        ...(dataUrl ? { dataUrl } : {}),
      },
    ]
  }
  if (type === 'attachment' && block.attachment) {
    const { label, mimeType, sizeBytes, artifactId } = block.attachment
    return [{ type: mediaType(mimeType), name: label || '', mimeType, sizeBytes, artifactId }]
  }
  if (type === 'attachment_error') return [{ type: 'missing', name: block.attachment?.label || '' }]
  return []
}

function mediaFromUpload(upload: any): ChatMedia {
  const mimeType: string = upload?.contentType ?? ''
  return { type: mediaType(mimeType), name: upload?.fileName || '', mimeType, sizeBytes: upload?.sizeBytes }
}

const SKILL_REF = /^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9-]*$/i

function offerFromBlock(block: any): ChatOffer[] {
  if (block?.type !== 'clawhub' || typeof block.name !== 'string') return []
  const { kind, name, skillRef, pluginId } = block
  const installed = block.installed === true
  if (kind === 'skill') return SKILL_REF.test(skillRef) ? [{ kind, id: skillRef, name, installed }] : []
  return kind === 'plugin' ? [{ kind, id: pluginId, name, installed }] : []
}

function sendIdOf(message: any): string | undefined {
  const key = message.__openclaw?.idempotencyKey ?? message.idempotencyKey
  return typeof key === 'string' && key ? key.replace(/:user$/, '') : undefined
}

function toRow(message: any, id: string): ChatRow | null {
  const role = typeof message?.role === 'string' ? message.role : ''
  if (role === 'toolResult') return { kind: 'tools', id, tools: message.toolName ? [message.toolName] : [] }
  if (role === 'system') {
    const reason = message.__openclaw?.kind
    return reason === 'compaction' || reason === 'reset' ? { kind: 'divider', id, reason } : null
  }
  if (role === 'custom') {
    const failure = message.openclawRunError
    return failure?.summary ? { kind: 'failure', id, runId: failure.runId ?? '', ...answerFailure(failure.summary, failure.cause) } : null
  }
  if (role !== 'user' && role !== 'assistant') return null
  const text = messageText(message)
  const blocks = Array.isArray(message.content) ? message.content : []
  const uploads = Array.isArray(message.__openclaw?.media) ? message.__openclaw.media : []
  const media = [...blocks.flatMap(mediaFromBlock), ...uploads.map(mediaFromUpload)]
  const offers = role === 'assistant' ? blocks.flatMap(offerFromBlock) : []
  if (!text && media.length === 0 && offers.length === 0) return null
  const runId = role === 'user' ? sendIdOf(message) : undefined
  return {
    kind: 'message',
    id,
    role,
    text,
    media,
    timestamp: message.timestamp,
    ...(offers.length > 0 ? { offers } : {}),
    ...(runId ? { runId } : {}),
  }
}

/** What to show for the rows of `chat.history`: no raw tool output, no internal notes. */
export function toChatRows(messages: unknown[]): ChatRow[] {
  const rows: ChatRow[] = []
  const seen = new Map<string, number>()
  for (const message of messages as any[]) {
    const base = String(message?.__openclaw?.id ?? message?.id ?? `${message?.role}-${message?.timestamp ?? ''}`)
    const repeat = seen.get(base) ?? 0
    const row = toRow(message, repeat ? `${base}#${repeat}` : base)
    if (!row) continue
    seen.set(base, repeat + 1)
    const last = rows[rows.length - 1]
    if (row.kind === 'tools' && last?.kind === 'tools') {
      last.tools = [...new Set([...last.tools, ...row.tools])]
    } else {
      rows.push(row)
    }
  }
  return rows
}
