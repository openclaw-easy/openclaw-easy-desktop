import { useTranslation } from 'react-i18next'
import type { Approval, ApprovalDecision } from '../../gateway/approvals'
import { Button } from '../ui/button'
import { Notice } from '../ui/notice'

/** In the order of the Tab key: the answer that is always safe first, the lasting permission last. It is shown at the left, away from the others. */
const ANSWERS = [
  { decision: 'deny', label: 'approvals.deny', variant: 'secondary' },
  { decision: 'allow-once', label: 'approvals.allowOnce', variant: 'primary' },
  { decision: 'allow-always', label: 'approvals.alwaysAllow', variant: 'quiet', className: '-order-1 -ml-4 mr-auto' },
] as const

interface ApprovalAnswersProps {
  approval: Approval
  disabled: boolean
  /** The last answer did not get through. */
  failed: boolean
  onAnswer: (decision: ApprovalDecision) => void
}

export function ApprovalAnswers({ approval: { kind, decisions }, disabled, failed, onAnswer }: ApprovalAnswersProps) {
  const { t } = useTranslation()
  return (
    <>
      {decisions.includes('allow-always') && (
        <p className="-order-2 basis-full text-sm text-soft">{t(kind === 'exec' ? 'approvals.alwaysCommand' : 'approvals.alwaysAction')}</p>
      )}
      {failed && <Notice tone="bad" className="-order-2 basis-full">{t('approvals.failed')}</Notice>}
      {ANSWERS.filter(({ decision }) => decisions.includes(decision)).map(({ decision, label, ...look }) => (
        <Button key={decision} {...look} disabled={disabled} onClick={() => onAnswer(decision)}>{t(label)}</Button>
      ))}
    </>
  )
}
