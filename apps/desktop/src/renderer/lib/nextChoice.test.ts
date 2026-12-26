import { describe, expect, it } from 'vitest'
import { nextChoice } from './nextChoice'

const values = ['a', 'b', 'c'] as const

describe('nextChoice', () => {
  it('moves with the arrow keys and goes round at the ends', () => {
    expect(nextChoice(values, 'a', 'ArrowRight')).toBe('b')
    expect(nextChoice(values, 'c', 'ArrowDown')).toBe('a')
    expect(nextChoice(values, 'a', 'ArrowLeft')).toBe('c')
    expect(nextChoice(values, 'b', 'ArrowUp')).toBe('a')
  })

  it('jumps to the first and last choice', () => {
    expect(nextChoice(values, 'b', 'Home')).toBe('a')
    expect(nextChoice(values, 'b', 'End')).toBe('c')
  })

  it('starts at an end when nothing is chosen', () => {
    expect(nextChoice(values, null, 'ArrowDown')).toBe('a')
    expect(nextChoice(values, null, 'ArrowUp')).toBe('c')
  })

  it('leaves other keys alone', () => {
    expect(nextChoice(values, 'a', 'Enter')).toBeNull()
    expect(nextChoice(values, 'a', 'x')).toBeNull()
    expect(nextChoice([], null, 'ArrowDown')).toBeNull()
  })
})
