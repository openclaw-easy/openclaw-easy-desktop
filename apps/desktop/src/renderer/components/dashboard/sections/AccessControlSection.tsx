import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useToast } from '../../../contexts/ToastContext'
import { saveChannelAccess } from '../../../stores/channelAccess'
import {
  approveDmAccess,
  approvedNames,
  dismissDmAccess,
  refreshDmAccess,
  useDmAccessStore,
  type DmAccessRequest,
} from '../../../stores/dmAccessStore'
import type { AccessChange, ChannelAccess } from '../../../../shared/channelAccess'
import { WECHAT_ID } from '../../../../shared/chatApps'
import { chatAppName } from '../../../lib/chatAppName'
import { Button, IconButton } from '../../ui/button'
import { getChannelIcon } from '../../ui/channel-icons'
import { Notice } from '../../ui/notice'
import { Page, Row, Rows, Section } from '../../ui/page'
import { Empty, Loading } from '../../ui/states'
import { OfflineNote } from '../OfflineNote'
import { ChannelAccessCard } from './ChannelAccessCard'

// Channel ids whose config entries are internal, not user-facing chat surfaces.
const HIDDEN_CHANNELS = new Set(['clickclack'])

export function AccessControlSection({ onAddChatApp }: { onAddChatApp: () => void }) {
  const { t } = useTranslation()
  const { addToast } = useToast()
  const [channels, setChannels] = useState<ChannelAccess[]>([])
  const { status: queueStatus, requests } = useDmAccessStore()
  const [loading, setLoading] = useState(true)
  const [settling, setSettling] = useState<string | null>(null)
  const [asking, setAsking] = useState<string | null>(null)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      void refreshDmAccess()
      const accessRes = await window.electronAPI?.getChannelAccess?.()
      if (accessRes?.success) {
        setChannels((accessRes.channels || []).filter((c) => !HIDDEN_CHANNELS.has(c.channelId)))
      } else if (accessRes?.error) {
        addToast(accessRes.error, 'error')
      }
    } finally {
      setLoading(false)
    }
  }, [addToast])

  useEffect(() => {
    load()
  }, [load])

  const save = async (channelId: string, change: AccessChange): Promise<boolean> => {
    try {
      await saveChannelAccess(channelId, change)
      await load(true)
      addToast(t('access.saved'), 'success')
      return true
    } catch (error) {
      console.error('[AccessControl] Could not save:', error)
      addToast(t('access.saveFailed'), 'error')
      return false
    }
  }

  const settle = async (req: DmAccessRequest, answer: 'dismiss' | 'someone-else' | 'me') => {
    const approve = answer !== 'dismiss'
    setSettling(req.requestId)
    try {
      if (approve) {
        await approveDmAccess(req, { isOwner: answer === 'me', notice: t('access.approvedNotice') })
        addToast(t('access.pairingApproved'), 'success')
        await load(true)
      } else {
        await dismissDmAccess(req)
      }
    } catch (error) {
      console.error('[AccessControl] Could not settle request:', error)
      addToast(t(approve ? 'access.pairingFailed' : 'access.dismissFailed'), 'error')
    } finally {
      setSettling(null)
      setAsking(null)
    }
  }

  const approve = (req: DmAccessRequest) => {
    const ownerKnown = channels.some((c) => c.channelId === req.channel && c.owners.length > 0)
    if (ownerKnown) void settle(req, 'someone-else')
    else setAsking(req.requestId)
  }

  const names = approvedNames()

  // The WeChat plugin decides by itself who may use it and has no approval step.
  const needsApproval = channels.some((c) => c.enabled && c.channelId !== WECHAT_ID && c.dmPolicy === 'pairing')
  const busy = settling !== null

  if (loading) return <Loading className="h-full" />

  return (
    <Page
      title={t('nav.access')}
      subtitle={t('access.subtitle')}
      actions={channels.length > 0 && <IconButton icon={RefreshCw} label={t('common.refresh')} onClick={() => load()} />}
    >
      {channels.length === 0 && (
        <Empty
          title={t('access.noChannels')}
          text={t('access.noChannelsText')}
          action={<Button variant="primary" onClick={onAddChatApp}>{t('nav.manageChannel')}</Button>}
        />
      )}

      {requests.length > 0 ? (
        <Section title={t('access.pendingPairing')} text={t('access.approveHint')}>
          <Rows>
            {requests.map((req) => (
              <Row
                key={req.requestId}
                title={req.senderName ?? req.senderId}
                text={`${req.channelLabel}, ID ${req.senderId}`}
                actions={
                  asking !== req.requestId && (
                    <>
                      <Button size="sm" variant="quiet" disabled={busy} onClick={() => settle(req, 'dismiss')}>{t('access.dismiss')}</Button>
                      <Button size="sm" disabled={busy} busy={settling === req.requestId} onClick={() => approve(req)}>
                        {t(settling === req.requestId ? 'access.approving' : 'access.approve')}
                      </Button>
                    </>
                  )
                }
              >
                {asking === req.requestId && (
                  <div className="mt-3 rounded-card bg-well p-4" role="group" aria-label={t('access.isThisYou')}>
                    <p className="font-semibold text-ink">{t('access.isThisYou')}</p>
                    <p className="mt-1 max-w-[75ch] text-sm">{t('access.isThisYouHint', { channel: req.channelLabel })}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button size="sm" autoFocus disabled={busy} onClick={() => settle(req, 'someone-else')}>{t('access.noSomeoneElse')}</Button>
                      <Button size="sm" disabled={busy} onClick={() => settle(req, 'me')}>{t('access.yesMe')}</Button>
                      <Button size="sm" variant="quiet" disabled={busy} onClick={() => setAsking(null)}>{t('common.cancel')}</Button>
                    </div>
                  </div>
                )}
              </Row>
            ))}
          </Rows>
        </Section>
      ) : !needsApproval ? null : queueStatus === 'offline' ? (
        <OfflineNote>{t('access.startToSee')}</OfflineNote>
      ) : queueStatus === 'error' ? (
        <Notice tone="warn">{t('access.requestsUnavailable')}</Notice>
      ) : (
        queueStatus === 'ready' && <Notice tone="info" role="none">{t('access.noRequests')}</Notice>
      )}

      {channels.length > 0 && (
        <div className="space-y-4">
          {channels.map((channel) => {
            const { channelId } = channel
            const Icon = getChannelIcon(channelId)
            const mark = Icon && <Icon size={28} className="shrink-0" />
            const name = chatAppName(t, channelId)
            return channelId === WECHAT_ID ? (
              <Rows key={channelId}>
                <Row mark={mark} title={name} text={t('access.weixinOwnerOnly')} />
              </Rows>
            ) : (
              <ChannelAccessCard
                key={channelId}
                mark={mark}
                name={name}
                access={channel}
                nameOf={(id) => names[`${channelId}:${id}`]}
                onSave={(change) => save(channelId, change)}
              />
            )
          })}
        </div>
      )}
    </Page>
  )
}
