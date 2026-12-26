import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast } from '../../contexts/ToastContext'
import { chatAppName } from '../../lib/chatAppName'
import { saveChannelAccess } from '../../stores/channelAccess'
import { closeToStrangers, type ChannelAccess } from '../../../shared/channelAccess'
import { Button } from '../ui/button'
import { Notice } from '../ui/notice'

const KEPT_OPEN_KEY = 'botsKeptOpen'

function keptOpen(): string[] {
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT_OPEN_KEY) ?? '[]')
    return Array.isArray(kept) ? kept : []
  } catch {
    return []
  }
}

/** Older versions connected bots that answer everyone; the owner decides, one bot at a time. */
export function OpenBotNotice({ page }: { page: string }) {
  const { t } = useTranslation()
  const { addToast } = useToast()
  const [open, setOpen] = useState<ChannelAccess[]>([])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let current = true
    void window.electronAPI?.getChannelAccess?.().then((result) => {
      if (!current || !result?.success) return
      const kept = keptOpen()
      setOpen((result.channels ?? []).filter((c) => closeToStrangers(c) && !kept.includes(c.channelId)))
    })
    return () => {
      current = false
    }
  }, [page])

  const bot = open[0]
  if (!bot) return null
  const channel = chatAppName(t, bot.channelId)

  const keepOpen = () => {
    localStorage.setItem(KEPT_OPEN_KEY, JSON.stringify([...keptOpen(), bot.channelId]))
    setOpen(open.slice(1))
  }
  const close = async () => {
    setSaving(true)
    try {
      await saveChannelAccess(bot.channelId, closeToStrangers(bot)!)
      setOpen(open.slice(1))
      addToast(t('openBot.closed', { channel }), 'success')
    } catch (error) {
      console.error('[OpenBotNotice] Could not save:', error)
      addToast(t('access.saveFailed'), 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Notice
      tone="warn"
      inline
      actions={
        <>
          <Button size="sm" variant="quiet" disabled={saving} onClick={keepOpen}>{t('openBot.keepOpen')}</Button>
          <Button size="sm" busy={saving} onClick={close}>{t('openBot.close')}</Button>
        </>
      }
    >
      {t('openBot.body', { channel })}
    </Notice>
  )
}
