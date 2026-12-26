import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Activity, AlertTriangle, ArrowDownLeft, ArrowUpRight, CheckCircle2, Clock, Cpu } from 'lucide-react'
import { useStore } from 'zustand'
import { ActivityFeed, fromLogs, type ActivityItem } from '../../../gateway/activity'
import { gateway } from '../../../gateway/app-gateway'
import { toolLabels } from '../../../gateway/tool-label'
import { chatAppName } from '../../../lib/chatAppName'
import { cn } from '../../../lib/utils'
import { findChatApp } from '../../../../shared/chatApps'
import { Segmented } from '../../ui/choice'
import { Notice } from '../../ui/notice'
import { Page, Rows, Section } from '../../ui/page'
import { Empty } from '../../ui/states'
import type { LogEntry } from '../types'

interface ActivitySectionProps {
  logs: LogEntry[]
  /** Go to the page an entry is about. */
  onJump: (page: string) => void
}

const FILTERS = ['all', 'messages', 'system', 'errors'] as const
type Filter = (typeof FILTERS)[number]

const MAX_ROWS = 200

const matches = (item: ActivityItem, filter: Filter) =>
  filter === 'all' || (filter === 'errors' ? item.failed : !item.failed && item.group === filter)

export function ActivitySection({ logs, onJump }: ActivitySectionProps) {
  const { t, i18n } = useTranslation()
  const feed = useMemo(() => new ActivityFeed(gateway), [])
  const { items: recorded, failed } = useStore(feed.state)
  const [filter, setFilter] = useState<Filter>('all')

  useEffect(() => feed.attach(), [feed])

  const items = useMemo(
    () => [...recorded, ...fromLogs(logs)].sort((a, b) => b.at - a.at).slice(0, MAX_ROWS),
    [recorded, logs],
  )
  const days = useMemo(() => {
    const groups = new Map<string, ActivityItem[]>()
    for (const item of items) {
      if (!matches(item, filter)) continue
      const day = dayName(item.at, i18n.language)
      groups.set(day, [...(groups.get(day) ?? []), item])
    }
    return [...groups]
  }, [items, filter, i18n.language])

  return (
    <Page
      title={t('nav.activityLog')}
      subtitle={t('activity.subtitle')}
      actions={
        <Segmented
          label={t('nav.activityLog')}
          value={filter}
          onChange={setFilter}
          options={FILTERS.map((value) => ({
            value,
            label: (
              <>
                {t(`activity.filters.${value}`)}
                <span className="font-normal tabular-nums text-soft">{items.filter((item) => matches(item, value)).length}</span>
              </>
            ),
          }))}
        />
      }
    >
      {failed && <Notice tone="bad">{t('activity.loadFailed')}</Notice>}
      {days.length === 0 && (
        <Empty
          title={t(filter === 'errors' ? 'activity.noProblems' : 'activity.empty')}
          text={filter !== 'errors' && t('activity.emptyHint')}
        />
      )}
      {days.map(([day, entries]) => (
        <Section key={day} title={<span className="inline-block first-letter:uppercase">{day}</span>}>
          <Rows>
            {entries.map((item) => <ActivityRow key={item.id} item={item} onJump={onJump} />)}
          </Rows>
        </Section>
      ))}
    </Page>
  )
}

function ActivityRow({ item, onJump }: { item: ActivityItem; onJump: ActivitySectionProps['onJump'] }) {
  const { t, i18n } = useTranslation()
  const Icon = iconFor(item)
  const target = pageFor(item)
  const at = new Date(item.at)
  const place = item.channel
    ? chatAppName(t, item.channel)
    : t(item.text.startsWith('task') ? 'nav.automations' : item.group === 'messages' ? 'nav.chat' : 'activity.filters.system')
  const row = (
    <>
      <Icon aria-hidden className={cn('h-[18px] w-[18px] shrink-0', item.failed ? 'text-bad' : 'text-soft')} />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-ink">{t(`activity.events.${item.text}`, { model: item.model })}</span>
        {item.tools && item.tools.length > 0 && (
          <span className="block text-soft">{t('chat.usedTools', { tools: toolLabels(item.tools, t) })}</span>
        )}
      </span>
      <span className="shrink-0 text-soft">{place}</span>
      <time dateTime={at.toISOString()} title={at.toLocaleString(i18n.language)} className="w-[68px] shrink-0 text-right tabular-nums text-soft">
        {at.toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' })}
      </time>
    </>
  )
  const look = 'flex w-full items-center gap-3.5 px-5 py-3 text-left text-sm'
  return (
    <li className="group">
      {target ? (
        <button
          type="button"
          onClick={() => onJump(target)}
          className={cn(look, 'transition-colors hover:bg-well group-first:rounded-t-card group-last:rounded-b-card')}
        >
          {row}
        </button>
      ) : (
        <div className={look}>{row}</div>
      )}
    </li>
  )
}

function iconFor({ failed, text }: ActivityItem) {
  if (failed) return AlertTriangle
  if (text.startsWith('task')) return Clock
  if (text === 'received') return ArrowDownLeft
  if (text === 'replied' || text === 'sent') return ArrowUpRight
  if (text === 'ready') return CheckCircle2
  return text === 'usingModel' ? Cpu : Activity
}

function pageFor({ channel, text, group }: ActivityItem): string | undefined {
  if (text.startsWith('task')) return 'cron'
  if (channel) return findChatApp(channel) && channel
  return group === 'messages' ? 'chat' : undefined
}

function dayName(timestamp: number, language: string): string {
  const day = new Date(timestamp)
  const daysAgo = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(timestamp).setHours(0, 0, 0, 0)) / 86_400_000)
  return daysAgo < 2
    ? new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(-daysAgo, 'day')
    : day.toLocaleDateString(language, { weekday: 'long', day: 'numeric', month: 'long' })
}
