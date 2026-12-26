import React, { useEffect, useState } from 'react'
import { ChevronDown, PanelLeftClose, PanelLeftOpen, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { isMac } from '../../lib/platform'
import { cn } from '../../lib/utils'
import { useWhatsNewStore } from '../../stores/whatsNewStore'
import { BrandLobster } from '../ui/brand-lobster'
import { IconButton } from '../ui/button'
import { Status, type Tone } from '../ui/notice'
import { navGroups, navItems, settingsItem, type NavItem } from './sidebarNav'

export interface AssistantState {
  tone: Tone | 'off'
  text: string
  busy?: boolean
}

interface SidebarProps {
  collapsed: boolean
  onToggleCollapsed: () => void
  page: string
  onSelect: (page: string) => void
  onSearch: () => void
  chatApps: NavItem[]
  assistant: AssistantState
}

export function Sidebar({ collapsed, onToggleCollapsed, page, onSelect, onSearch, chatApps, assistant }: SidebarProps) {
  const { t } = useTranslation()
  const [unfolded, setUnfolded] = useState(false)
  const inMore = navGroups.some((group) => group.folded && group.items.some(({ id }) => id === page))
  useEffect(() => {
    if (inMore) setUnfolded(true)
  }, [inMore])

  const entry = (item: NavItem) => (
    <NavEntry key={item.id} item={item} active={page === item.id} collapsed={collapsed} onClick={() => onSelect(item.id)} />
  )
  const toggle = (
    <IconButton
      icon={collapsed ? PanelLeftOpen : PanelLeftClose}
      label={t(collapsed ? 'sidebar.expand' : 'sidebar.collapse')}
      onClick={onToggleCollapsed}
    />
  )

  return (
    <aside className={cn('flex h-full shrink-0 flex-col border-r bg-side transition-[width] duration-200 ease-sea', collapsed ? 'w-[76px]' : 'w-[248px]')}>
      {/* The window's own buttons lie on top of this area. */}
      <div className={cn('window-drag shrink-0 px-3 pb-2', isMac ? 'pt-11' : 'pt-[calc(env(titlebar-area-height,0px)+12px)]')}>
        <div className={cn('flex items-center', collapsed ? 'flex-col gap-2' : 'justify-between')}>
          <div className="flex items-center gap-2 pl-1.5">
            <BrandLobster size={28} label={collapsed ? 'OpenClaw Easy' : undefined} />
            {!collapsed && <span className="whitespace-nowrap font-display text-lg font-semibold text-ink">OpenClaw Easy</span>}
          </div>
          {toggle}
        </div>
        <button
          type="button"
          onClick={onSearch}
          aria-label={t('commandPalette.open')}
          title={collapsed ? t('commandPalette.open') : undefined}
          className={cn(
            'mt-2.5 flex h-[34px] w-full items-center gap-2.5 rounded-ctl border border-edge bg-card text-sm text-soft transition-colors hover:border-edge hover:text-ink',
            collapsed ? 'justify-center' : 'px-3',
          )}
        >
          <Search aria-hidden className="h-4 w-4 shrink-0" />
          {!collapsed && (
            <>
              <span className="flex-1 truncate text-left">{t('commandPalette.open')}</span>
              <kbd className="font-sans text-xs">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
            </>
          )}
        </button>
      </div>

      <nav aria-label={t('commandPalette.pages')} className="min-h-0 flex-1 overflow-y-auto pb-2 pl-3 pr-3 [scrollbar-gutter:stable] [&::-webkit-scrollbar]:w-2">
        {navGroups.map((group) => {
          const items = navItems(group, chatApps)
          const open = !group.folded || unfolded || collapsed
          return (
            <div key={group.id} role="group" aria-label={group.label && t(group.label)} className="mt-1.5">
              {collapsed ? (
                group.label && <div className="mx-3 mb-2 border-t border-edge/40" />
              ) : group.folded ? (
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={`nav-${group.id}`}
                  onClick={() => setUnfolded(!unfolded)}
                  className="flex h-7 w-full items-center gap-1.5 rounded-ctl px-2.5 text-xs font-semibold text-soft transition-colors hover:text-ink"
                >
                  {t(group.label!)}
                  <ChevronDown aria-hidden className={cn('h-3.5 w-3.5 transition-transform duration-150', !open && '-rotate-90')} />
                </button>
              ) : (
                group.label && <h2 className="flex h-7 items-center px-2.5 font-sans text-xs font-semibold tracking-normal text-soft">{t(group.label)}</h2>
              )}
              <div id={`nav-${group.id}`} hidden={!open} className="space-y-px">
                {items.map(entry)}
              </div>
            </div>
          )
        })}
      </nav>

      <div className="shrink-0 border-t border-edge/30 px-3 py-2">
        <div className="flex items-center gap-1">
          <div className="min-w-0 flex-1">{entry(settingsItem)}</div>
          {!collapsed && <VersionButton />}
        </div>
        <button
          type="button"
          onClick={() => onSelect('home')}
          title={collapsed ? assistant.text : undefined}
          className={cn('flex min-h-8 w-full items-center rounded-ctl px-2.5 py-1 text-left hover:bg-edge/10', collapsed && 'justify-center')}
        >
          <Status tone={assistant.tone} busy={assistant.busy}>
            <span role="status" className={cn(collapsed && 'sr-only')}>{assistant.text}</span>
          </Status>
        </button>
      </div>
    </aside>
  )
}

function NavEntry({ item, active, collapsed, onClick }: { item: NavItem; active: boolean; collapsed: boolean; onClick: () => void }) {
  const { t } = useTranslation()
  const Icon = item.icon
  const label = t(item.label)
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      aria-label={label}
      title={collapsed ? label : undefined}
      className={cn(
        'flex h-8 w-full items-center gap-2.5 rounded-ctl text-sm transition-colors duration-100',
        collapsed ? 'justify-center' : 'px-2.5',
        active ? 'bg-sea/15 font-semibold text-ink' : 'text-body hover:bg-edge/15 hover:text-ink',
      )}
    >
      <Icon className={cn('h-[18px] w-[18px] shrink-0', active ? 'text-sea' : 'text-soft')} />
      {!collapsed && <span className="truncate">{label}</span>}
    </button>
  )
}

/** Opens "What's new" again. */
function VersionButton() {
  const { t } = useTranslation()
  const { version, show } = useWhatsNewStore()
  if (!version) return null
  return (
    <button type="button" onClick={show} title={t('whatsNew.badgeTitle')} className="rounded px-1.5 py-1 text-xs text-soft hover:text-ink">
      {version}
    </button>
  )
}
