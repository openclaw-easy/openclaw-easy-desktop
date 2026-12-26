import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ExternalLink, RotateCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useStore } from 'zustand'
import type { AppProviderConfig } from '../../../shared/appConfig'
import { useGatewayRequest } from '../../gateway/app-gateway'
import { errorMessage } from '../../gateway/gateway-client'
import { SetupRun, type SetupStep } from '../../gateway/setup-steps'
import { accountFrom, type ACCOUNTS } from '../../lib/aiChoice'
import { modelName } from '../../lib/modelChoices'
import { callGateway } from '../../stores/gatewayStore'
import { Button, TextButton } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { More } from '../ui/disclosure'
import { Field, Input, SecretInput } from '../ui/field'
import { Notice } from '../ui/notice'
import { Loading } from '../ui/states'
import { AnswerButton, Done, StartFirst } from './setupParts'

type SavedAccount = NonNullable<AppProviderConfig['account']>

interface AiSetupDialogProps {
  account: (typeof ACCOUNTS)[number]
  assistantRunning: boolean
  onStartAssistant: () => Promise<void>
  /** OpenClaw has tested the sign-in and uses it. The app still has to remember it. */
  onSignedIn: (account: SavedAccount) => Promise<void>
  onClose: () => void
}

/** Signing in with an account the user already has. The assistant leads and this shows what it asks for. */
export function AiSetupDialog({ account, assistantRunning, onStartAssistant, onSignedIn, onClose }: AiSetupDialogProps) {
  const { t } = useTranslation()
  const connected = useGatewayRequest() !== null
  const run = useMemo(() => new SetupRun(callGateway, (url) => void window.electronAPI.openExternal(url)), [])
  const state = useStore(run.state)
  const [saved, setSaved] = useState<SavedAccount | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const started = useRef(false)

  const start = () => {
    setSaveError(null)
    void run.start('openclaw.setup.auth.start', { authChoice: account.signIn })
  }
  useEffect(() => {
    if (!connected || started.current) return
    started.current = true
    start()
  }, [connected])
  // The assistant leads one setup at a time, so an abandoned one would block the next.
  useEffect(
    () => () => {
      started.current = false
      void run.cancel()
    },
    [run],
  )

  const isDone = state.phase === 'done'
  useEffect(() => {
    if (!isDone) return
    accountFrom(callGateway, account)
      .then(async (found) => {
        await onSignedIn(found)
        setSaved(found)
      })
      .catch((error) => setSaveError(errorMessage(error)))
  }, [isDone])

  const failure = saveError ?? (state.phase === 'failed' ? describeFailure(state.reason, state.message) : null)

  function describeFailure(reason: string, message: string): string {
    if (reason === 'busy') return t('aiChoice.setup.busy')
    if (reason === 'offline') return t('aiChoice.setup.offline')
    if (reason === 'billing') return t('aiChoice.setup.noCredit', { name: account.name })
    return [t('aiChoice.setup.failed'), message].filter(Boolean).join(' ')
  }

  return (
    <Dialog open onClose={onClose} title={t('aiChoice.signInWith', { name: account.name })} width="md" closeOnBackdropClick={false}>
      {saved ? (
        <Done
          title={t('aiChoice.setup.done', { name: account.name })}
          next={t('aiChoice.nowUses', { model: modelName(saved.model) })}
          onClose={onClose}
        />
      ) : failure ? (
        <Notice tone="bad" actions={<Button size="sm" icon={RotateCw} onClick={start}>{t('common.tryAgain')}</Button>}>
          {failure}
        </Notice>
      ) : !connected && !started.current ? (
        <StartFirst text={t('aiChoice.setup.startFirst')} assistantRunning={assistantRunning} onStartAssistant={onStartAssistant} />
      ) : state.phase === 'ask' && !state.step.externalUrl ? (
        <Question key={state.step.id} step={state.step} problem={state.problem} onAnswer={(value) => run.answer(value)} />
      ) : state.phase === 'ask' || (state.phase === 'working' && state.url) ? (
        <InBrowser
          url={(state.phase === 'ask' ? state.step.externalUrl : state.url)!}
          code={state.phase === 'ask' ? state.step.deviceCode?.code : state.code}
          onPaste={state.phase === 'ask' && state.step.type === 'text' ? (value) => run.answer(value) : undefined}
        />
      ) : (
        <Loading>{(state.phase === 'working' && state.message) || t('common.loading')}</Loading>
      )}
    </Dialog>
  )
}

function InBrowser({ url, code, onPaste }: {
  url: string
  code?: string
  /** For browsers that cannot return to the app by themselves. */
  onPaste?: (address: string) => void
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-5">
      <Notice tone="info" busy>{t('aiChoice.setup.inBrowser')}</Notice>
      {code && (
        <div>
          <p>{t('aiChoice.setup.code')}</p>
          <p className="mt-2 select-text rounded-card bg-well py-3 text-center font-mono text-2xl font-semibold tracking-widest text-ink">{code}</p>
        </div>
      )}
      <Button icon={ExternalLink} onClick={() => void window.electronAPI.openExternal(url)}>{t('aiChoice.setup.openAgain')}</Button>
      {onPaste && (
        <More summary={t('aiChoice.setup.stuck')}>
          <p>{t('aiChoice.setup.stuckHint')}</p>
          <AnswerField label={t('aiChoice.setup.address')} onAnswer={onPaste} />
        </More>
      )}
    </div>
  )
}

function AnswerField({ label, sensitive, placeholder, initial = '', onAnswer }: {
  label: string
  sensitive?: boolean
  placeholder?: string
  initial?: string
  onAnswer: (value: string) => void
}) {
  const { t } = useTranslation()
  const [value, setValue] = useState(initial)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (value.trim()) onAnswer(value.trim())
  }
  const Control = sensitive ? SecretInput : Input
  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label={label}>
        <Control value={value} onChange={(event) => setValue(event.target.value)} placeholder={placeholder} />
      </Field>
      <Button variant="primary" type="submit" disabled={!value.trim()}>{t('aiChoice.setup.continue')}</Button>
    </form>
  )
}

/** The texts come from OpenClaw, in English. */
function Question({ step, problem, onAnswer }: { step: SetupStep; problem?: string; onAnswer: (value: unknown) => void }) {
  const { t } = useTranslation()
  const text = step.message ?? step.title ?? ''
  if (step.type === 'text') {
    return (
      <div className="space-y-4">
        {problem && <Notice tone="bad">{problem}</Notice>}
        <AnswerField
          label={text}
          sensitive={step.sensitive}
          placeholder={step.placeholder}
          initial={typeof step.initialValue === 'string' ? step.initialValue : ''}
          onAnswer={onAnswer}
        />
      </div>
    )
  }
  return (
    <div className="space-y-4">
      <p className="whitespace-pre-wrap">{text}</p>
      {problem && <Notice tone="bad">{problem}</Notice>}
      {step.type === 'select' ? (
        <div className="space-y-2">
          {step.options?.map(({ value, label, hint }) => (
            <AnswerButton key={label} title={label} text={hint} onClick={() => onAnswer(value)} />
          ))}
        </div>
      ) : step.type === 'confirm' ? (
        <div className="flex gap-2">
          <Button onClick={() => onAnswer(false)}>{t('common.no')}</Button>
          <Button variant="primary" onClick={() => onAnswer(true)}>{t('common.yes')}</Button>
        </div>
      ) : (
        <Button variant="primary" onClick={() => onAnswer(step.initialValue)}>{t('aiChoice.setup.continue')}</Button>
      )}
    </div>
  )
}
