/** The assistant names its daily notes by their day, sometimes with a topic after it. */
export function dailyNote(path: string): { day: string; topic: string } | null {
  const match = /^memory\/(\d{4}-\d\d-\d\d)(?:-(.+))?\.md$/.exec(path)
  if (!match || Number.isNaN(Date.parse(match[1]))) return null
  return { day: match[1], topic: (match[2] ?? '').replaceAll('-', ' ') }
}

/** Notes without a day first, then the days, newest first. */
export function sortMemory<T extends { name: string }>(files: T[]): T[] {
  const day = ({ name }: T) => dailyNote(name)?.day
  return [
    ...files.filter((file) => !day(file)),
    ...files.filter(day).sort((a, b) => day(b)!.localeCompare(day(a)!)),
  ]
}
