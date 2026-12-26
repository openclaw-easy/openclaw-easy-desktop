import { useTranslation } from 'react-i18next'
import { CHAT_APPS, type ChatApp } from '../../../../shared/chatApps'
import { chatAppKey, chatAppName } from '../../../lib/chatAppName'
import { useChannelStatusStore } from '../../../stores/channelStatusStore'
import { Button } from '../../ui/button'
import { getChannelIcon } from '../../ui/channel-icons'
import { Page, Row, Rows, Section } from '../../ui/page'
import { ChannelStateBadge } from '../ChannelStateBadge'

interface AddNewChannelSectionProps {
  onSetUp: (channelId: string) => void
  onOpen: (channelId: string) => void
}

/** Every chat app the owner can connect; connected ones lead to their own page. */
export function AddNewChannelSection({ onSetUp, onOpen }: AddNewChannelSectionProps) {
  const { t } = useTranslation()
  const statuses = useChannelStatusStore((store) => store.statuses)
  const connected = CHAT_APPS.filter(({ id }) => statuses[id])
  const others = CHAT_APPS.filter(({ id }) => !statuses[id])

  const list = (apps: readonly ChatApp[]) => (
    <Rows>
      {apps.map(({ id }) => {
        const status = statuses[id]
        const Icon = getChannelIcon(id)
        const channel = chatAppName(t, id)
        return (
          <Row
            key={id}
            mark={Icon && <Icon size={36} className="shrink-0" />}
            title={channel}
            badge={status && <ChannelStateBadge state={status.state} />}
            text={!status && t(`channels.${chatAppKey(id)}Desc`)}
            actions={
              <Button
                aria-label={t(status ? 'channels.manageChannel' : 'channels.setupChannel', { channel })}
                onClick={() => (status ? onOpen(id) : onSetUp(id))}
              >
                {t(status ? 'channels.manage' : 'channels.setup')}
              </Button>
            }
          />
        )
      })}
    </Rows>
  )

  return (
    <Page title={t('nav.manageChannel')} subtitle={t('channels.subtitle')}>
      {others.length > 0 && list(others)}
      {connected.length > 0 && <Section title={t('channels.yours')}>{list(connected)}</Section>}
    </Page>
  )
}
