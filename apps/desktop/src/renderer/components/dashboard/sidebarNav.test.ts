import { describe, expect, it } from 'vitest'
import en from '../../i18n/locales/en.json'
import { navGroups, navItems, settingsItem, type NavItem } from './sidebarNav'

const telegram: NavItem = { id: 'telegram', label: 'Telegram', icon: () => null }
const group = (id: string) => navGroups.find((candidate) => candidate.id === id)!

describe('navItems', () => {
  it('always offers the page where new senders are approved, below the connected chat apps', () => {
    expect(navItems(group('chatApps'), [telegram]).map(({ id }) => id)).toEqual(['telegram', 'setup', 'access'])
    expect(navItems(group('chatApps'), []).map(({ id }) => id)).toEqual(['setup', 'access'])
  })

  it('leaves the other groups alone', () => {
    for (const other of navGroups.filter(({ id }) => id !== 'chatApps')) {
      expect(navItems(other, [telegram])).toEqual(other.items)
    }
  })
})

describe('the entries', () => {
  const items = [...navGroups.flatMap((g) => g.items), settingsItem]

  it('lead to one page each', () => {
    expect(new Set(items.map(({ id }) => id)).size).toBe(items.length)
  })

  it('have a name in the language files', () => {
    const names: Record<string, string> = en.nav
    expect(items.filter(({ label }) => !names[label.replace('nav.', '')])).toEqual([])
  })
})
