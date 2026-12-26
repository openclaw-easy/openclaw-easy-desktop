import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useStore } from 'zustand'
import { approvals, gateway } from '../../gateway/app-gateway'
import type { Approval } from '../../gateway/approvals'
import { chatAppName } from '../../lib/chatAppName'
import { cn } from '../../lib/utils'
import { Dialog } from '../ui/dialog'
import { Badge, Notice, ToneIcon } from '../ui/notice'
import { ApprovalAnswers } from './ApprovalAnswers'

/** Long enough that a click or key press meant for something else cannot answer. */
const ARM_AFTER_MS = 600

function Request({ approval, total }: { approval: Approval; total: number }) {
  const { t } = useTranslation()
  const answering = useStore(approvals.state, (state) => state.answering !== null)
  const failed = useStore(approvals.state, (state) => state.failed === approval.id)
  const [armed, setArmed] = useState(false)
  const [now, setNow] = useState(Date.now())
  const content = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const arm = setTimeout(() => setArmed(true), ARM_AFTER_MS)
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      clearTimeout(arm)
      clearInterval(tick)
    }
  }, [])

  const seconds = Math.max(0, Math.ceil((approval.expiresAtMs - now) / 1000))
  const { kind, title, description, detail, command, warning, folder, host, channel } = approval
  const facts = [
    [t('approvals.folder'), folder],
    [t('approvals.askedFrom'), channel && channel !== 'webchat' ? chatAppName(t, channel) : undefined],
  ].filter(([, value]) => value)

  return (
    <Dialog
      open
      onClose={() => undefined}
      dismissable={false}
      width="md"
      mark={<ToneIcon tone="warn" className={cn('mt-0.5 h-6 w-6', approval.critical && 'text-bad')} />}
      title={
        <span className="flex items-center justify-between gap-3">
          {t(kind === 'exec' ? 'approvals.commandTitle' : 'approvals.actionTitle')}
          {total > 1 && <Badge>{t('approvals.position', { total })}</Badge>}
        </span>
      }
      text={
        seconds > 60
          ? t('approvals.minutesLeft', { time: Math.ceil(seconds / 60) })
          : t('approvals.secondsLeft', { time: seconds })
      }
      // So that no button has the focus when the question appears.
      initialFocus={content}
      actions={
        <ApprovalAnswers
          approval={approval}
          disabled={!armed || answering}
          failed={failed}
          onAnswer={(decision) => void approvals.answer(approval.id, decision)}
        />
      }
    >
      <div ref={content} tabIndex={0} className="-mx-2.5 -mt-2 space-y-3 rounded-ctl px-2.5 pb-2 pt-2 text-sm focus-visible:-outline-offset-2">
        {facts.length > 0 && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            {facts.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-soft">{label}</dt>
                <dd className="break-all">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {warning && <Notice tone="warn" role="none"><p className="whitespace-pre-wrap break-words">{warning}</p></Notice>}
        {kind === 'exec' ? (
          <p>{t(host === 'node' ? 'approvals.commandElsewhere' : 'approvals.commandHere')}</p>
        ) : (
          <p className="break-words font-semibold text-ink">{title}</p>
        )}
        {description && <p className="whitespace-pre-wrap break-words">{description}</p>}
        {command && (
          <pre className="select-text whitespace-pre-wrap break-all rounded-ctl bg-well p-3.5 font-mono text-sm text-ink">{command}</pre>
        )}
        {detail && <p className="whitespace-pre-wrap break-words">{detail}</p>}
      </div>
    </Dialog>
  )
}

/** Asks the user on whichever page they are, and calls them back when they are in another app. */
export function ApprovalDialog() {
  const { t } = useTranslation()
  const items = useStore(approvals.state, (state) => state.items)
  const connected = useStore(gateway.state, (state) => state.status === 'ready')
  const announced = useRef(new Set<string>())

  useEffect(() => {
    const fresh = items.filter((item) => !announced.current.has(item.id))
    if (fresh.length === 0) return
    fresh.forEach((item) => announced.current.add(item.id))
    void window.electronAPI.notifyIfAway(t('approvals.noticeTitle'), t('approvals.noticeBody'))
  }, [items, t])

  const current = items[0]
  if (!current || !connected) return null
  return <Request key={current.id} approval={current} total={items.length} />
}
