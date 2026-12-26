import { describe, expect, it } from 'vitest'
import { dailyNote, sortMemory } from './memoryNotes'

describe('dailyNote', () => {
  it('reads the day, and the topic if there is one', () => {
    expect(dailyNote('memory/2026-12-24.md')).toEqual({ day: '2026-12-24', topic: '' })
    expect(dailyNote('memory/2026-12-24-train-tickets.md')).toEqual({ day: '2026-12-24', topic: 'train tickets' })
  })

  it('leaves other notes alone', () => {
    for (const path of ['USER.md', 'memory/people/anna.md', 'memory/2026-12-245.md', 'memory/2026-13-01.md'])
      expect(dailyNote(path)).toBeNull()
  })
})

describe('sortMemory', () => {
  it('puts the newest day first, below the notes without a day', () => {
    const files = ['USER.md', 'MEMORY.md', 'memory/2026-12-20.md', 'memory/2026-12-24-trains.md', 'memory/2026-12-24.md', 'memory/people/anna.md']
    expect(sortMemory(files.map((name) => ({ name }))).map(({ name }) => name)).toEqual([
      'USER.md', 'MEMORY.md', 'memory/people/anna.md', 'memory/2026-12-24-trains.md', 'memory/2026-12-24.md', 'memory/2026-12-20.md',
    ])
  })
})
