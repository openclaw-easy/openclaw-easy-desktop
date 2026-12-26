import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, MessageCircle, Pencil, Plus, RefreshCw, RotateCcw, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useStore } from 'zustand'
import { useToast } from '../../../contexts/ToastContext'
import { gateway } from '../../../gateway/app-gateway'
import { ConversationList, type Conversation } from '../../../gateway/conversations'
import { chatAppName } from '../../../lib/chatAppName'
import { Button, IconButton } from '../../ui/button'
import { getChannelIcon } from '../../ui/channel-icons'
import { ConfirmDialog, Dialog } from '../../ui/dialog'
import { Field, Input, SearchInput, Select } from '../../ui/field'
import { Notice } from '../../ui/notice'
import { Page } from '../../ui/page'
import { Empty, Loading } from '../../ui/states'

interface SessionsSectionProps {
  onOpen: (key: string) => void
  onNewChat: () => void
  /** The conversation is gone, so nothing should keep showing it. */
  onRemoved: (key: string) => void
}

const SEARCH_DELAY_MS = 300
const PERIODS: Array<[number, string]> = [
  [0, 'sessions.allSessions'],
  [60, 'sessions.lastHour'],
  [720, 'sessions.last12Hours'],
  [1440, 'sessions.last24Hours'],
  [4320, 'sessions.last3Days'],
]

export function conversationTitle(conversation: Conversation, t: (key: string) => string): string {
  return conversation.isMain ? t('sessions.mainConversation') : (conversation.title ?? t('sessions.untitled'))
}

export function SessionsSection({ onOpen, onNewChat, onRemoved }: SessionsSectionProps) {
  const { t, i18n } = useTranslation()
  const { addToast } = useToast()
  const list = useMemo(() => new ConversationList(gateway), [])
  const { status, items } = useStore(list.state)
  const connected = useStore(gateway.state, (state) => state.status === 'ready')
  const [query, setQuery] = useState('')
  const [minutes, setMinutes] = useState(0)
  const [renaming, setRenaming] = useState<{ conversation: Conversation; name: string } | null>(null)
  const [removing, setRemoving] = useState<Conversation | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => list.attach(), [list])

  const typing = useRef<ReturnType<typeof setTimeout>>()
  const search = (text: string) => {
    setQuery(text)
    clearTimeout(typing.current)
    typing.current = setTimeout(() => void list.search(text), SEARCH_DELAY_MS)
  }

  const ago = (timestamp?: number) => {
    if (!timestamp) return t('common.never')
    const passed = Math.floor((Date.now() - timestamp) / 60_000)
    if (passed < 1) return t('common.justNow')
    if (passed < 60) return t('common.minutesAgo', { count: passed })
    if (passed < 24 * 60) return t('common.hoursAgo', { count: Math.floor(passed / 60) })
    if (passed < 7 * 24 * 60) return t('common.daysAgo', { count: Math.floor(passed / (24 * 60)) })
    return new Date(timestamp).toLocaleDateString(i18n.language)
  }

  const change = async (action: () => Promise<void>, failed: string) => {
    setBusy(true)
    try {
      await action()
      setRenaming(null)
      setRemoving(null)
    } catch {
      addToast(t(failed), 'error')
    } finally {
      setBusy(false)
    }
  }
  const rename = () =>
    renaming && change(() => list.rename(renaming.conversation, renaming.name), 'sessions.renameFailed')
  const remove = () =>
    removing &&
    change(
      async () => {
        await list.remove(removing)
        onRemoved(removing.key)
      },
      removing.isMain ? 'sessions.startOverFailed' : 'sessions.deleteFailed',
    )

  const filtered = Boolean(query) || minutes > 0

  return (
    <Page
      title={t('nav.sessions')}
      subtitle={t('sessions.subtitle')}
      actions={<Button variant="primary" icon={Plus} disabled={!connected} onClick={onNewChat}>{t('sessions.newChat')}</Button>}
    >
      <div className="space-y-4">
        <div className="flex gap-2.5">
          <SearchInput className="flex-1" value={query} onChange={(e) => search(e.target.value)} placeholder={t('sessions.searchPlaceholder')} />
          <Select
            className="shrink-0"
            aria-label={t('sessions.period')}
            value={minutes}
            onChange={(e) => {
              setMinutes(Number(e.target.value))
              void list.filter(Number(e.target.value))
            }}
          >
            {PERIODS.map(([value, label]) => (
              <option key={value} value={value}>
                {t(label)}
              </option>
            ))}
          </Select>
        </div>

        {!connected && items.length === 0 ? (
          <Empty title={t('sessions.offlineHint')} />
        ) : status === 'failed' ? (
          <Notice
            tone="bad"
            inline
            actions={<Button size="sm" icon={RefreshCw} onClick={() => void list.refresh()}>{t('common.retry')}</Button>}
          >
            {t('sessions.loadFailed')}
          </Notice>
        ) : status === 'loading' ? (
          <Loading />
        ) : items.length === 0 ? (
          <Empty
            title={t(filtered ? 'sessions.noMatch' : 'sessions.noSessions')}
            text={filtered ? undefined : t('sessions.emptyHint')}
          />
        ) : (
          <ul className="divide-y overflow-hidden rounded-card border bg-card">
            {items.map((item) => {
              const AppIcon = (item.channel && !item.isMain && getChannelIcon(item.channel)) || MessageCircle
              const title = conversationTitle(item, t)
              return (
                <li key={item.key} className="flex items-center gap-1 pr-3 transition-colors hover:bg-edge/10">
                  <button
                    type="button"
                    onClick={() => onOpen(item.key)}
                    className="flex min-w-0 flex-1 items-center gap-4 py-3.5 pl-5 pr-2 text-left focus-visible:-outline-offset-2"
                  >
                    <AppIcon className="h-5 w-5 shrink-0 text-soft" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2.5">
                        <span className="truncate font-semibold text-ink">{title}</span>
                        {item.channel && !item.isMain && (
                          <span className="shrink-0 text-xs text-soft">{chatAppName(t, item.channel)}</span>
                        )}
                        {item.running && <Loader2 role="img" aria-label={t('chat.thinking')} className="h-3.5 w-3.5 shrink-0 animate-spin text-sea" />}
                      </span>
                      {item.preview && <span className="block truncate text-sm text-soft">{item.preview}</span>}
                    </span>
                    <span className="shrink-0 text-xs text-soft">{ago(item.updatedAt)}</span>
                  </button>
                  <span className="flex w-[68px] shrink-0 justify-end">
                    {!item.isMain && (
                      <IconButton
                        icon={Pencil}
                        label={`${t('sessions.rename')}: ${title}`}
                        tooltip={t('sessions.rename')}
                        onClick={() => setRenaming({ conversation: item, name: item.title ?? '' })}
                      />
                    )}
                    <IconButton
                      danger={!item.isMain}
                      icon={item.isMain ? RotateCcw : Trash2}
                      label={`${t(item.isMain ? 'sessions.startOver' : 'sessions.deleteSession')}: ${title}`}
                      tooltip={t(item.isMain ? 'sessions.startOver' : 'sessions.deleteSession')}
                      onClick={() => setRemoving(item)}
                    />
                  </span>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <Dialog
        open={renaming !== null}
        onClose={() => setRenaming(null)}
        dismissable={!busy}
        closeOnBackdropClick={false}
        title={t('sessions.renameTitle')}
        actions={
          <>
            <Button disabled={busy} onClick={() => setRenaming(null)}>{t('common.cancel')}</Button>
            <Button variant="primary" type="submit" form="rename-conversation" busy={busy}>{t('common.save')}</Button>
          </>
        }
      >
        <form
          id="rename-conversation"
          onSubmit={(e) => {
            e.preventDefault()
            void rename()
          }}
        >
          <Field label={t('sessions.newName')}>
            <Input
              value={renaming?.name ?? ''}
              maxLength={100}
              onChange={(e) => renaming && setRenaming({ ...renaming, name: e.target.value })}
            />
          </Field>
        </form>
      </Dialog>

      {removing && (
        <ConfirmDialog
          open
          title={t(removing.isMain ? 'sessions.startOver' : 'sessions.deleteSession')}
          text={
            <>
              <strong className="mb-1.5 block break-words">{conversationTitle(removing, t)}</strong>
              {t(removing.isMain ? 'sessions.startOverConfirm' : 'sessions.deleteConfirm')}
            </>
          }
          confirm={t(removing.isMain ? 'sessions.startOver' : 'common.delete')}
          busy={busy}
          onConfirm={() => void remove()}
          onClose={() => setRemoving(null)}
        />
      )}
    </Page>
  )
}
