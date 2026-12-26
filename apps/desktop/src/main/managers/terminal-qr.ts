/** Remove color, cursor and other escape codes from terminal output. */
export function stripAnsi(s: string): string {
  // Covers CSI (ESC [ ...), OSC (ESC ] ... BEL/ST), and standalone ESC sequences
  // commonly used by chalk/ansi-colors. The CSI form is what
  // qrcode-terminal emits; the others are belt-and-suspenders.
  return s
    .replace(/\[[0-9;?]*[ -/]*[@-~]/g, '') // CSI sequences
    .replace(/\][^]*(|\\)/g, '') // OSC sequences
    .replace(/[@-Z\\-_]/g, '') // Other Fe escape sequences
}

/**
 * Reads the last complete QR code that the `qrcode-terminal` package printed,
 * as rows of dark (true) and light modules. It draws two rows per line, and its
 * block characters are the light modules, as if on a black screen.
 */
export function readTerminalQr(output: string): boolean[][] | null {
  const lines = stripAnsi(output).split(/\r?\n/)
  for (let top = lines.length - 1; top >= 0; top--) {
    if (!/^▄{20,}$/.test(lines[top])) continue
    const size = lines[top].length - 2
    const rows = lines.slice(top + 1, top + 1 + Math.ceil(size / 2))
    if (rows.length < Math.ceil(size / 2) || rows.some((row) => row.length !== size + 2)) continue
    return Array.from({ length: size }, (_, y) => {
      const light = y % 2 === 0 ? '█▀' : '█▄'
      return Array.from({ length: size }, (_, x) => !light.includes(rows[y >> 1][x + 1]))
    })
  }
  return null
}

/** Draws a QR code with the white margin scanners need, as an image address. */
export function qrImage(modules: boolean[][]): string {
  const side = modules.length + 8
  const dark = modules.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : [])))
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 ${side} ${side}" width="${side * 8}" height="${side * 8}" shape-rendering="crispEdges">` +
    `<rect x="-4" y="-4" width="${side}" height="${side}" fill="#fff"/><path d="${dark.join('')}"/></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}
