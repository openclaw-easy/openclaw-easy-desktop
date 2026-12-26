/** Some models write their thoughts and tool calls into the answer. In code, such tags are part of it. */
const CODE = '```[\\s\\S]*?(?:```|$)|`[^`\\n]+`'
const HIDDEN = '(?:antml:|mm:)?(?:think|thinking|thought|reasoning)|antthinking|function_calls(?:_results)?'
const MARKS = '<\\|[^|\\s]*\\|>|<\\/?final>'

const FINISHED = new RegExp(`(${CODE})|<(${HIDDEN})>[\\s\\S]*?</\\2>|</?(?:${HIDDEN})>|${MARKS}`, 'gi')
const UNFINISHED = new RegExp(`(${CODE})|<(${HIDDEN})>[\\s\\S]*?(?:</\\2>|$)|${MARKS}`, 'gi')

const withoutHidden = (text: string, hidden: RegExp) => text.replace(hidden, (_, code) => code ?? '')

/** Until July 2026 OpenClaw stored some answers as JSON: a list of blocks per line, sometimes several times over. */
function unwrapStored(text: string): string {
  if (!text.startsWith('[{') || !text.includes('"output_text"')) return text
  try {
    const blocks: any[] = text.split('\n').filter(Boolean).flatMap((line) => JSON.parse(line))
    return blocks.every((block) => block?.type === 'output_text') ? unwrapStored(blocks.map((block) => block.text).join('')) : text
  } catch {
    return text
  }
}

function rawText({ content, text }: any): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return typeof text === 'string' ? text : ''
  return content
    .filter((block) => ['text', 'input_text', 'output_text'].includes(block?.type) && typeof block.text === 'string')
    .map((block) => unwrapStored(block.text))
    .join('\n')
}

/** The words of one message from the Gateway, which has already removed its own notes from them. */
export function messageText(message: any): string {
  if (!message) return ''
  const raw = rawText(message)
  const text = (message.role === 'assistant' ? withoutHidden(raw, FINISHED) : raw).trim()
  if (!text && message.stopReason === 'error' && typeof message.errorMessage === 'string') return message.errorMessage
  return text
}

/** The words of a reply that is still being written. */
export const liveReplyText = (text: string): string => withoutHidden(text, UNFINISHED).trim()
