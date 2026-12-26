/** The reply being written right now, as raw text. */
export interface LiveReply {
  runId: string
  text: string
}

export interface ChatDeltaFrame {
  runId: string
  deltaText: string
  replace?: boolean
  message?: unknown
}

function messageText(message: unknown): string | null {
  const content = (message as { content?: unknown } | undefined)?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return null
  const texts = content.flatMap((block) => (block?.type === 'text' && typeof block.text === 'string' ? [block.text] : []))
  return texts.length > 0 ? texts.join('') : null
}

/**
 * Only the first frame of a run carries the whole message so far; later frames
 * carry just the new text, or a full replacement when `replace` is set.
 */
export function applyDelta(live: LiveReply | null, frame: ChatDeltaFrame): LiveReply {
  const whole = messageText(frame.message) ?? (frame.replace ? frame.deltaText : null)
  const before = live?.runId === frame.runId ? live.text : ''
  return { runId: frame.runId, text: whole ?? before + frame.deltaText }
}
