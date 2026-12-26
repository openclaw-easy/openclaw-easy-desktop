import { useTranslation } from 'react-i18next'
import type { ChannelState } from '../../stores/channelStatusStore'
import { Status } from '../ui/notice'

const TONES = { connected: 'ok', starting: 'warn', problem: 'bad', offline: 'off' } as const

export function ChannelStateBadge({ state }: { state: ChannelState }) {
  const { t } = useTranslation()
  return <Status tone={TONES[state]} busy={state === 'starting'}>{t(`channelStatus.${state}`)}</Status>
}
