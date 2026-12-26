import { describe, expect, it } from 'vitest'
import { groupActions, type PaletteAction } from './CommandPalette'

const action = (id: string, group: string): PaletteAction => ({ id, group, title: id, icon: () => null, perform: () => {} })

describe('groupActions', () => {
  it('keeps the groups and their entries in the order they first appear', () => {
    const groups = groupActions([action('a', 'Pages'), action('b', 'Assistant'), action('c', 'Pages'), action('d', 'Help')])
    expect(groups.map(({ label, items }) => [label, items.map(({ id }) => id)])).toEqual([
      ['Pages', ['a', 'c']],
      ['Assistant', ['b']],
      ['Help', ['d']],
    ])
  })

  it('handles no entries', () => {
    expect(groupActions([])).toEqual([])
  })
})
