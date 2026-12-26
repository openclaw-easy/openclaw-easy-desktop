import { Command } from 'cmdk'
import { Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../lib/utils'
import type { NavItem } from './dashboard/sidebarNav'

export interface PaletteAction {
  id: string
  group: string
  title: string
  icon: NavItem['icon']
  /** More words that find the action. */
  keywords?: string
  perform: () => void | Promise<unknown>
}

interface CommandPaletteProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  actions: PaletteAction[]
}

/** The groups stand in the order in which they first appear. */
export function groupActions(actions: PaletteAction[]) {
  const groups = new Map<string, PaletteAction[]>()
  for (const action of actions) groups.set(action.group, [...(groups.get(action.group) ?? []), action])
  return Array.from(groups, ([label, items]) => ({ label, items }))
}

export function CommandPalette({ open, onOpenChange, actions }: CommandPaletteProps) {
  const { t } = useTranslation()
  return (
    <Command.Dialog
      open={open}
      onOpenChange={onOpenChange}
      label={t('commandPalette.title')}
      overlayClassName="fixed inset-0 z-50 animate-fade bg-[rgb(4_16_25/0.6)]"
      contentClassName="fixed left-1/2 top-[14vh] z-50 w-[min(560px,calc(100vw-48px))] -translate-x-1/2 overflow-hidden rounded-panel border bg-card shadow-float focus:outline-none"
    >
      <div className="flex items-center gap-3 border-b px-5">
        <Search aria-hidden className="h-[18px] w-[18px] shrink-0 text-soft" />
        <Command.Input
          autoFocus
          placeholder={t('commandPalette.placeholder')}
          className="h-[52px] w-full bg-transparent text-base text-ink focus-visible:outline-none"
        />
      </div>
      <Command.List className="max-h-[min(420px,60vh)] overflow-y-auto p-2">
        <Command.Empty className="px-3 py-8 text-center text-sm text-soft">{t('commandPalette.empty')}</Command.Empty>
        {groupActions(actions).map(({ label, items }) => (
          <Command.Group
            key={label}
            heading={label}
            className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-soft"
          >
            {items.map(({ id, title, icon: Icon, keywords, perform }) => (
              <Command.Item
                key={id}
                value={`${title} ${keywords ?? ''}`}
                onSelect={() => {
                  onOpenChange(false)
                  void Promise.resolve(perform()).catch((error) => console.error(`[CommandPalette] ${id} failed:`, error))
                }}
                className={cn('flex h-10 items-center gap-3 rounded-ctl px-3 text-sm text-body', 'data-[selected=true]:bg-sea/15 data-[selected=true]:text-ink')}
              >
                <Icon className="h-[18px] w-[18px] shrink-0 text-soft" />
                {title}
              </Command.Item>
            ))}
          </Command.Group>
        ))}
      </Command.List>
    </Command.Dialog>
  )
}
