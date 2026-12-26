/** Where an arrow key goes in a group of choices; null for other keys. */
export function nextChoice<T>(values: readonly T[], current: T | null, key: string): T | null {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[key]
  if (key === 'Home') return values[0] ?? null
  if (key === 'End') return values[values.length - 1] ?? null
  if (!step || values.length === 0) return null
  const from = current === null ? -1 : values.indexOf(current)
  if (from < 0) return values[step > 0 ? 0 : values.length - 1]
  return values[(from + step + values.length) % values.length]
}
