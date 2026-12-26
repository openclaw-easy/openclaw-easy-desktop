/**
 * JSON5 reader. OpenClaw's own config format is JSON5 (comments, trailing
 * commas, unquoted keys, single quotes), so a hand-edited file that
 * `JSON.parse` rejects is usually perfectly valid.
 */

export class Json5SyntaxError extends Error {
  constructor(message: string, readonly line: number, readonly column: number) {
    super(`${message} (line ${line}, column ${column})`)
    this.name = 'Json5SyntaxError'
  }
}

const WHITESPACE = /[\t\v\f\n\r\u2028\u2029\ufeff\p{Zs}]/u
const LINE_END = /[\n\r\u2028\u2029]/
const ID_START = /[$_\p{L}\p{Nl}]/u
const ID_PART = /[$_\u200c\u200d\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}]/u
const NUMBER = /[+-]?(?:Infinity|NaN|0[xX][0-9a-fA-F]+|(?:(?:0|[1-9]\d*)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)/y
const SIMPLE_ESCAPES: Record<string, string> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' }

export function parseJson5(text: string): unknown {
  let pos = 0

  const fail = (message: string, at = pos): never => {
    const lines = text.slice(0, at).split(/\r\n|[\n\r\u2028\u2029]/)
    throw new Json5SyntaxError(message, lines.length, lines[lines.length - 1].length + 1)
  }

  const unexpected = (): never =>
    pos >= text.length ? fail('Unexpected end of file') : fail(`Unexpected "${charAt(pos)}"`)

  const charAt = (index: number): string => {
    const code = text.codePointAt(index)
    return code === undefined ? '' : String.fromCodePoint(code)
  }

  const skipSpace = (): void => {
    while (pos < text.length) {
      if (WHITESPACE.test(text[pos])) {
        pos++
      } else if (text.startsWith('//', pos)) {
        while (pos < text.length && !LINE_END.test(text[pos])) pos++
      } else if (text.startsWith('/*', pos)) {
        const end = text.indexOf('*/', pos + 2)
        if (end < 0) fail('Comment is never closed')
        pos = end + 2
      } else {
        return
      }
    }
  }

  const readHex = (length: number): string => {
    const digits = text.slice(pos, pos + length)
    if (digits.length !== length || !/^[0-9a-fA-F]+$/.test(digits)) fail('Invalid escape')
    pos += length
    return String.fromCharCode(parseInt(digits, 16))
  }

  const readString = (): string => {
    const quote = text[pos]
    const start = pos++
    let out = ''
    for (;;) {
      if (pos >= text.length) fail('Text is never closed', start)
      const char = text[pos]
      if (char === quote) {
        pos++
        return out
      }
      if (char === '\n' || char === '\r') fail('Text is never closed', start)
      pos++
      if (char !== '\\') {
        out += char
        continue
      }
      const escaped = text[pos++]
      if (escaped === undefined) fail('Text is never closed', start)
      if (escaped === 'x') out += readHex(2)
      else if (escaped === 'u') out += readHex(4)
      else if (escaped === '\r') pos += text[pos] === '\n' ? 1 : 0
      else if (LINE_END.test(escaped)) continue
      else if (escaped === '0' && !/\d/.test(text[pos] ?? '')) out += '\0'
      else if (/\d/.test(escaped)) fail('Invalid escape', pos - 1)
      else out += SIMPLE_ESCAPES[escaped] ?? escaped
    }
  }

  const readKey = (): string => {
    if (text[pos] === '"' || text[pos] === "'") return readString()
    let out = ''
    for (;;) {
      let char = charAt(pos)
      const at = pos
      if (char === '\\') {
        pos++
        if (text[pos] !== 'u') unexpected()
        pos++
        char = readHex(4)
      } else {
        pos += char.length
      }
      if (char === '' || !(out === '' ? ID_START : ID_PART).test(char)) {
        pos = at
        return out === '' ? unexpected() : out
      }
      out += char
    }
  }

  const readObject = (): Record<string, unknown> => {
    const out: Record<string, unknown> = {}
    pos++
    for (;;) {
      skipSpace()
      if (text[pos] === '}') {
        pos++
        return out
      }
      const key = readKey()
      skipSpace()
      if (text[pos] !== ':') unexpected()
      pos++
      // Plain assignment to "__proto__" would change the prototype instead.
      Object.defineProperty(out, key, { value: readValue(), writable: true, enumerable: true, configurable: true })
      skipSpace()
      if (text[pos] === ',') pos++
      else if (text[pos] !== '}') unexpected()
    }
  }

  const readArray = (): unknown[] => {
    const out: unknown[] = []
    pos++
    for (;;) {
      skipSpace()
      if (text[pos] === ']') {
        pos++
        return out
      }
      out.push(readValue())
      skipSpace()
      if (text[pos] === ',') pos++
      else if (text[pos] !== ']') unexpected()
    }
  }

  const readValue = (): unknown => {
    skipSpace()
    const char = text[pos]
    if (char === '{') return readObject()
    if (char === '[') return readArray()
    if (char === '"' || char === "'") return readString()
    for (const [word, value] of [['true', true], ['false', false], ['null', null]] as const) {
      if (text.startsWith(word, pos)) {
        pos += word.length
        return value
      }
    }
    NUMBER.lastIndex = pos
    const match = NUMBER.exec(text)
    if (!match) return unexpected()
    pos += match[0].length
    const negative = match[0].startsWith('-')
    const magnitude = Number(match[0].replace(/^[+-]/, ''))
    return negative ? -magnitude : magnitude
  }

  const value = readValue()
  skipSpace()
  if (pos < text.length) unexpected()
  return value
}
