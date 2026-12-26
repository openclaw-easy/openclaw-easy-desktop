import { describe, expect, it } from 'vitest'
import { qrImage, readTerminalQr, stripAnsi } from './terminal-qr'

const ESC = String.fromCharCode(27)

/** Same drawing rules as qrcode-terminal's `small` mode. */
function draw(modules: boolean[][]): string {
  const size = modules.length
  const lines = ['▄'.repeat(size + 2)]
  for (let y = 0; y < size; y += 2) {
    const cells = modules[y].map((top, x) => {
      const bottom = modules[y + 1]?.[x] ?? false
      return top ? (bottom ? ' ' : '▄') : bottom ? '▀' : '█'
    })
    lines.push(`█${cells.join('')}█`)
  }
  if (size % 2 === 0) lines.push('▀'.repeat(size + 2))
  return lines.join('\r\n') + '\r\n'
}

const pattern = (size: number, seed: number) =>
  Array.from({ length: size }, (_, y) => Array.from({ length: size }, (_, x) => (x * 7 + y * 13 + x * y + seed) % 3 === 0))

describe('stripAnsi', () => {
  it('leaves plain text and line breaks alone', () => {
    expect(stripAnsi('hello\nworld')).toBe('hello\nworld')
  })

  it('removes color codes and window titles', () => {
    expect(stripAnsi(`${ESC}[47m${ESC}[30m▄▄▄${ESC}[0m`)).toBe('▄▄▄')
    const title = stripAnsi(`${ESC}]0;Tab Title${String.fromCharCode(7)}plain text`)
    expect(title).not.toContain('Tab Title')
    expect(title).toContain('plain text')
  })
})

describe('readTerminalQr', () => {
  it.each([29, 41])('reads back a code of %i modules between other output', (size) => {
    const code = pattern(size, 1)
    expect(readTerminalQr(`Starting…\r\n${ESC}[0m${draw(code)}Waiting…\r\n`)).toEqual(code)
  })

  it('waits until the whole code has arrived', () => {
    const output = draw(pattern(41, 1))
    expect(readTerminalQr(output.slice(0, output.length - 60))).toBeNull()
    expect(readTerminalQr('no code here')).toBeNull()
  })

  it('takes the newest code, and keeps the old one while a new one arrives', () => {
    const [first, second] = [pattern(41, 1), pattern(41, 2)]
    const output = draw(first) + 'Refreshing…\r\n' + draw(second)
    expect(readTerminalQr(output)).toEqual(second)
    expect(readTerminalQr(output.slice(0, output.length - 60))).toEqual(first)
  })
})

describe('qrImage', () => {
  it('draws the dark modules black on white, with a margin', () => {
    const svg = decodeURIComponent(qrImage([[true, false], [false, true]]).replace('data:image/svg+xml,', ''))
    expect(svg).toContain('viewBox="-4 -4 10 10"')
    expect(svg).toContain('fill="#fff"')
    expect(svg).toContain('<path d="M0 0h1v1h-1zM1 1h1v1h-1z"/>')
  })
})
