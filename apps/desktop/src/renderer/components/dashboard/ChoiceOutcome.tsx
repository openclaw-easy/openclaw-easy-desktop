import { useTranslation } from 'react-i18next'
import type { AppProviderConfig } from '../../../shared/appConfig'
import type { ChoiceResult } from '../../lib/aiChoice'
import { OWN_KEY_PROVIDERS } from '../../lib/modelChoices'
import { Button } from '../ui/button'
import { Notice } from '../ui/notice'

/** Where the money or the account is, for messages. */
export function providerName({ aiProvider, account, byok }: AppProviderConfig): string {
  if (aiProvider === 'account' && account) return account.name
  if (aiProvider === 'byok' && byok) return OWN_KEY_PROVIDERS[byok.provider].name
  return 'Ollama'
}

interface ChoiceOutcomeProps {
  choice: AppProviderConfig
  outcome: ChoiceResult
  onGoToAgents: () => void
  onConnectChatApp: () => void
}

/** Whether the AI just chosen answers. "Saved" and "tested" are different things. */
export function ChoiceOutcome({ choice, outcome, onGoToAgents, onConnectChatApp }: ChoiceOutcomeProps) {
  const { t } = useTranslation()
  const name = providerName(choice)

  let text: string
  let action: { label: string; onClick: () => void } | undefined
  if (outcome.result === 'works') {
    text = t('aiChoice.works')
    action = { label: t('aiChoice.connectChatApp'), onClick: onConnectChatApp }
  } else if (outcome.result === 'saved') {
    text = t('aiChoice.saved')
  } else if (outcome.result === 'unchanged') {
    text = t('aiChoice.unchanged')
    action = { label: t('aiChoice.goToAgents'), onClick: onGoToAgents }
  } else if (outcome.result === 'refused') {
    text = [t('aiChoice.refused', { name }), outcome.message].filter(Boolean).join(' ')
  } else if (outcome.status === 'billing') {
    text = t('aiChoice.noCredit', { name })
  } else {
    text = t('aiChoice.problem', { message: outcome.message })
  }

  const isGood = outcome.result === 'works' || outcome.result === 'saved'
  return (
    <Notice
      tone={outcome.result === 'works' ? 'ok' : outcome.result === 'saved' ? 'info' : outcome.result === 'refused' ? 'bad' : 'warn'}
      inline
      role={isGood ? 'status' : 'alert'}
      className="break-words"
      actions={action && <Button size="sm" onClick={action.onClick}>{action.label}</Button>}
    >
      {text}
    </Notice>
  )
}
