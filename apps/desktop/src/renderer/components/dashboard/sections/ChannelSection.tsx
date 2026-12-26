import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WECHAT_ID } from '../../../../shared/chatApps'
import type { ChannelAccess } from '../../../../shared/channelAccess'
import { chatAppName } from '../../../lib/chatAppName'
import { restartChannel } from '../../../stores/channelConnection'
import { refreshChannelStatus, useChannelStatusStore } from '../../../stores/channelStatusStore'
import { useGatewayRequest } from '../../../gateway/app-gateway'
import { Button } from '../../ui/button'
import { getChannelIcon } from '../../ui/channel-icons'
import { Notice } from '../../ui/notice'
import { Page, Row, Rows } from '../../ui/page'
import { Empty } from '../../ui/states'
import { ChannelStateBadge } from '../ChannelStateBadge'
import { DisconnectDialog } from '../DisconnectDialog'
import { OfflineNote } from '../OfflineNote'

interface ChannelSectionProps {
  channelId: string
  onNavigate: (page: 'access' | 'agents' | 'setup') => void
  onSetUpAgain: () => void
}

/** Names of the agents that a routing rule sends messages of this chat app to. */
async function loadAnsweringAgents(channelId: string): Promise<string[]> {
  const [{ bindings }, agents] = await Promise.all([window.electronAPI.listAgentBindings(), window.electronAPI.listAgents()])
  const ids = (bindings ?? []).filter(({ match }) => match.channel === channelId).map(({ agentId }) => agentId)
  return [...new Set(ids)].map((id) => agents.find((agent) => agent.id === id)?.name || id)
}

export function ChannelSection({ channelId, onNavigate, onSetUpAgain }: ChannelSectionProps) {
  const { t, i18n } = useTranslation()
  const status = useChannelStatusStore((store) => store.statuses[channelId])
  const reachable = useGatewayRequest() !== null
  const [access, setAccess] = useState<ChannelAccess | null>(null)
  const [agents, setAgents] = useState<string[]>([])
  const [retrying, setRetrying] = useState(false)
  const [retryError, setRetryError] = useState<string | null>(null)
  const [disconnecting, setDisconnecting] = useState(false)
  const channel = chatAppName(t, channelId)
  const Icon = getChannelIcon(channelId)

  useEffect(() => {
    if (reachable) refreshChannelStatus(channelId).catch((error) => console.warn('[ChannelSection] Check failed:', error))
  }, [channelId, reachable])

  useEffect(() => {
    void window.electronAPI.getChannelAccess().then((result) => {
      setAccess(result.channels?.find((entry) => entry.channelId === channelId) ?? null)
    })
    loadAnsweringAgents(channelId).then(setAgents, (error) => console.warn('[ChannelSection] No agents:', error))
  }, [channelId])

  const retry = async () => {
    setRetrying(true)
    setRetryError(null)
    try {
      await restartChannel(channelId)
    } catch (error) {
      setRetryError(error instanceof Error ? error.message : String(error))
    } finally {
      setRetrying(false)
    }
  }

  const title = (
    <span className="flex items-center gap-3">
      {Icon && <Icon size={32} className="shrink-0" />}
      {channel}
    </span>
  )

  if (!status) {
    return (
      <Page title={title}>
        <Empty
          title={t('channelStatus.notConnected', { channel })}
          text={t('nextStep.chatApp.text')}
          action={<Button variant="primary" onClick={onSetUpAgain}>{t('channels.setupChannel', { channel })}</Button>}
        />
      </Page>
    )
  }

  const { state, issue, detail, lastInboundAt } = status
  const advice = issue === 'intent' || issue === 'auth' ? issue : issue || state === 'problem' ? 'other' : null

  return (
    <Page
      title={title}
      subtitle={<ChannelStateBadge state={state} />}
      actions={<Button onClick={() => setDisconnecting(true)}>{t('channels.disconnect')}</Button>}
    >
      {state === 'offline' && <OfflineNote>{t('channelStatus.assistantOffHint')}</OfflineNote>}
      {advice && (
        <Notice
          tone={state === 'problem' ? 'bad' : 'warn'}
          title={t(`channelStatus.advice.${advice}`, { channel })}
          actions={
            advice === 'auth' ? (
              <Button size="sm" onClick={onSetUpAgain}>{t('channelStatus.signInAgain')}</Button>
            ) : (
              <Button size="sm" busy={retrying} onClick={() => void retry()}>{t(retrying ? 'common.restarting' : 'common.tryAgain')}</Button>
            )
          }
        >
          {detail}
        </Notice>
      )}
      {retryError && <Notice tone="bad" title={t('channelStatus.retryFailed', { channel })}>{retryError}</Notice>}
      {channelId === 'line' && (
        <Notice tone="warn" role="none" title={t('channelSetup.line.warningTitle')}>{t('channelSetup.line.warning')}</Notice>
      )}
      <Rows>
        {state !== 'offline' && (
          <Row
            title={t('channelStatus.lastMessage')}
            text={
              lastInboundAt
                ? new Date(lastInboundAt).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
                : t('channelStatus.noMessage')
            }
          />
        )}
        <Row
          title={t('nav.access')}
          text={channelId === WECHAT_ID ? t('access.weixinOwnerOnly') : access ? t(`channelStatus.who.${access.dmPolicy}`) : '…'}
          actions={
            channelId !== WECHAT_ID && (
              <Button aria-label={t('channelStatus.changeAccess')} onClick={() => onNavigate('access')}>{t('common.change')}</Button>
            )
          }
        />
        <Row
          title={t('channelStatus.answeredBy')}
          text={agents.length > 0 ? agents.join(', ') : t('channelStatus.mainAgent')}
          actions={<Button aria-label={t('channelStatus.changeAgent')} onClick={() => onNavigate('agents')}>{t('common.change')}</Button>}
        />
      </Rows>

      {disconnecting && (
        <DisconnectDialog channelId={channelId} onClose={() => setDisconnecting(false)} onDisconnected={() => onNavigate('setup')} />
      )}
    </Page>
  )
}
