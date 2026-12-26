import { useEffect, useRef, useState } from 'react'
import { Check, Copy, ExternalLink, RotateCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useToast } from '../../contexts/ToastContext'
import { chatAppKey, chatAppName } from '../../lib/chatAppName'
import { expectChannelChange } from '../../stores/channelStatusStore'
import { useGatewayRequest } from '../../gateway/app-gateway'
import { linkWhatsApp } from '../../stores/whatsAppLink'
import type { WhatsAppUse } from '../../../shared/channelAccess'
import { FEISHU_SITES, WECHAT_ID, findChatApp, readFields, type ChatApp, type WeChatLoginEvent } from '../../../shared/chatApps'
import { Button } from '../ui/button'
import { Segmented } from '../ui/choice'
import { Dialog } from '../ui/dialog'
import { Field, Input, SecretInput } from '../ui/field'
import { Notice } from '../ui/notice'
import { Loading } from '../ui/states'
import { AnswerButton, Done, StartFirst } from './setupParts'
import { SLACK_MANIFEST } from './slackManifest'

interface ChannelSetupDialogProps {
  channelId: string
  assistantRunning: boolean
  onStartAssistant: () => Promise<void>
  onClose: () => void
  /** The chat app is set up and the dialog can go away. */
  onConnected: () => void
}

export function ChannelSetupDialog(props: ChannelSetupDialogProps) {
  const { channelId, onClose } = props
  const { t } = useTranslation()
  const app = findChatApp(channelId)
  if (!app) return null
  if (app.id !== 'whatsapp' && app.id !== WECHAT_ID) return <TokenSetup {...props} app={app} />
  return (
    <Dialog open onClose={onClose} title={t('channels.setupChannel', { channel: chatAppName(t, channelId) })} width="md" closeOnBackdropClick={false}>
      {app.id === 'whatsapp' ? <WhatsAppSetup {...props} /> : <WeChatSetup {...props} />}
    </Dialog>
  )
}

type Step =
  | { name: 'choose' }
  /** `text` is what the user waits for; the QR code by default. */
  | { name: 'loading'; text?: string }
  | { name: 'scan'; code: string }
  | { name: 'expired' }
  | { name: 'failed'; reason: string }
  | { name: 'done' }

function WhatsAppSetup({ assistantRunning, onStartAssistant, onConnected }: ChannelSetupDialogProps) {
  const { t } = useTranslation()
  const reachable = useGatewayRequest() !== null
  const [use, setUse] = useState<WhatsAppUse | null>(null)
  const [step, setStep] = useState<Step>({ name: 'choose' })
  const running = useRef<AbortController | null>(null)
  useEffect(() => () => running.current?.abort(), [])

  const start = async (chosen: WhatsAppUse) => {
    running.current?.abort()
    const attempt = new AbortController()
    running.current = attempt
    const show = (next: Step) => {
      if (!attempt.signal.aborted) setStep(next)
    }
    setUse(chosen)
    show({ name: 'loading' })
    try {
      const result = await linkWhatsApp(chosen, { signal: attempt.signal, onQr: (code) => show({ name: 'scan', code }) })
      if (result === 'linked') expectChannelChange('whatsapp')
      show(result === 'linked' ? { name: 'done' } : { name: 'expired' })
    } catch (error) {
      show({ name: 'failed', reason: error instanceof Error ? error.message : String(error) })
    }
  }

  if (step.name === 'done') {
    const next = use === 'own' ? 'channelSetup.whatsapp.ownDone' : 'channelSetup.whatsapp.separateDone'
    return (
      <Done
        title={t('channels.connectedSuccess', { channel: chatAppName(t, 'whatsapp') })}
        next={t(next)}
        onClose={onConnected}
      />
    )
  }
  if (step.name === 'choose' && !reachable) {
    return (
      <StartFirst
        text={t('channelSetup.startFirst')}
        assistantRunning={assistantRunning}
        onStartAssistant={onStartAssistant}
      />
    )
  }
  if (step.name === 'choose') {
    return (
      <div className="space-y-2.5">
        <p className="font-semibold text-ink">{t('channelSetup.whatsapp.question')}</p>
        {(['own', 'separate'] as const).map((choice) => (
          <AnswerButton
            key={choice}
            title={t(`channelSetup.whatsapp.${choice}`)}
            text={t(`channelSetup.whatsapp.${choice}Hint`)}
            onClick={() => void start(choice)}
          />
        ))}
      </div>
    )
  }
  return <QrStep step={step} channelId="whatsapp" onRetry={() => void start(use!)} />
}

function QrStep({ step, channelId, onRetry }: {
  step: Step
  channelId: string
  onRetry: () => void
}) {
  const { t } = useTranslation()
  const channel = chatAppName(t, channelId)
  if (step.name === 'scan') {
    return (
      <div className="space-y-5">
        <p>{t(`channelSetup.${chatAppKey(channelId)}.scan`)}</p>
        <img src={step.code} alt={t('channels.scanQRWith', { channel })} className="mx-auto w-64 rounded-card border bg-white p-3" />
        <Notice tone="info" busy>{t('channelSetup.waitingForScan')}</Notice>
      </div>
    )
  }
  if (step.name === 'expired' || step.name === 'failed') {
    return (
      <Notice
        tone={step.name === 'expired' ? 'warn' : 'bad'}
        title={step.name === 'expired' ? t('channelSetup.codeExpired') : t('channelSetup.notConnected', { channel })}
        actions={<Button size="sm" icon={RotateCw} onClick={onRetry}>{t('channelSetup.newCode')}</Button>}
      >
        {step.name === 'expired' ? t('channelSetup.codeExpiredHint') : step.reason}
      </Notice>
    )
  }
  return <Loading>{step.name === 'loading' && step.text ? step.text : t('channelSetup.loadingCode')}</Loading>
}

function WeChatSetup({ onConnected }: ChannelSetupDialogProps) {
  const { t } = useTranslation()
  const [event, setEvent] = useState<WeChatLoginEvent | { state: 'checking' } | null>(null)
  const [number, setNumber] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    setEvent(null)
    return window.electronAPI.startWeChatLogin((next) => {
      if (next.state === 'connected') expectChannelChange(WECHAT_ID)
      setNumber('')
      setEvent(next)
    })
  }, [attempt])

  if (event?.state === 'connected') {
    return (
      <Done
        title={t('channels.connectedSuccess', { channel: chatAppName(t, WECHAT_ID) })}
        next={t('channelSetup.weixin.done')}
        onClose={onConnected}
      />
    )
  }
  if (event?.state === 'code') {
    return (
      <form
        className="space-y-4"
        onSubmit={(submit) => {
          submit.preventDefault()
          void window.electronAPI.answerWeChat(number.trim())
          setEvent({ state: 'checking' })
        }}
      >
        <Field label={t('channelSetup.weixin.number')} error={event.wrong && t('channelSetup.weixin.numberWrong')}>
          <Input autoFocus inputMode="numeric" autoComplete="off" value={number} onChange={(change) => setNumber(change.target.value)} />
        </Field>
        <Button variant="primary" type="submit" disabled={!/^\d+$/.test(number.trim())}>{t('channels.connect')}</Button>
      </form>
    )
  }

  const waiting = event?.state === 'installing' || event?.state === 'checking' ? t(`channelSetup.weixin.${event.state}`) : undefined
  const step: Step =
    event?.state === 'scan'
      ? { name: 'scan', code: event.image }
      : event?.state === 'failed'
        ? { name: 'failed', reason: event.reason ?? t('channelSetup.weixin.failed') }
        : { name: 'loading', text: waiting }
  return <QrStep step={step} channelId={WECHAT_ID} onRetry={() => setAttempt((n) => n + 1)} />
}

function TokenSetup({ app, assistantRunning, onClose, onConnected }: ChannelSetupDialogProps & { app: ChatApp }) {
  const { t } = useTranslation()
  const { addToast } = useToast()
  const [input, setInput] = useState<Record<string, string>>({})
  const [left, setLeft] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  const channel = chatAppName(t, app.id)
  const { values, invalid } = readFields(app, input)
  const site = app.id === 'feishu' ? FEISHU_SITES[values.domain] : app.site

  const connect = async () => {
    setBusy(true)
    setError(null)
    try {
      const result = await window.electronAPI.connectChannel(app.id, values)
      if (result.success === false) {
        const fields = (result.fields ?? []).map((field) => t(`channelSetup.${app.id}.${field}`)).join(' / ')
        setError(t(`channelSetup.error.${result.reason}`, { channel, fields, detail: result.detail ?? '' }))
        return
      }
      expectChannelChange(app.id)
      const next = !assistantRunning ? 'connectedStartAssistant' : result.approvalRequired ? 'connectedNeedsApproval' : 'connectedSuccess'
      addToast(t(`channels.${next}`, { channel }), 'success', 20000)
      if (result.unchecked) addToast(t('channels.notChecked', { channel }), 'info', 20000)
      onConnected()
    } catch (caught) {
      setError(t('channelSetup.error.failed', { channel, detail: caught instanceof Error ? caught.message : String(caught) }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('channels.setupChannel', { channel })}
      width="md"
      closeOnBackdropClick={false}
      actions={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" type="submit" form="chat-app" disabled={invalid.length > 0} busy={busy}>{t('channels.connect')}</Button>
        </>
      }
    >
      <form
        id="chat-app"
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault()
          if (invalid.length === 0 && !busy) void connect()
        }}
      >
        {app.id === 'line' && <Notice tone="warn" title={t('channelSetup.line.warningTitle')}>{t('channelSetup.line.warning')}</Notice>}

        {app.fields.filter((field) => field.options).map(({ key, options }) => (
          <div key={key}>
            <p className="mb-1.5 text-sm font-semibold text-ink">{t(`channelSetup.${app.id}.${key}`)}</p>
            <Segmented
              label={t(`channelSetup.${app.id}.${key}`)}
              value={values[key]}
              options={options!.map((option) => ({ value: option, label: t(`channelSetup.${app.id}.${option}`) }))}
              onChange={(option) => setInput({ ...input, [key]: option })}
            />
          </div>
        ))}

        <ol className="space-y-2.5">
          {t(`channelSetup.${app.id}.steps`).split('\n').map((step, index) => (
            <li key={step} className="flex gap-3">
              <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-edge text-xs font-semibold text-soft">{index + 1}</span>
              <span className="min-w-0 pt-0.5">{step}</span>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2 pl-9">
          {site && (
            <Button icon={ExternalLink} onClick={() => void window.electronAPI.openExternal(site)}>
              {t('channelSetup.open', { site: new URL(site).host })}
            </Button>
          )}
          {app.id === 'slack' && (
            <Button icon={copied ? Check : Copy} onClick={() => void navigator.clipboard.writeText(SLACK_MANIFEST).then(() => setCopied(true))}>
              {t(copied ? 'channelSetup.slack.copied' : 'channelSetup.slack.copy')}
            </Button>
          )}
        </div>

        {app.fields.filter((field) => !field.options).map(({ key, secret, example }) => {
          const wrong = left.includes(key) && Boolean(input[key]?.trim()) && invalid.includes(key)
          const Control = secret ? SecretInput : Input
          return (
            <Field key={key} label={t(`channelSetup.${app.id}.${key}`)} error={wrong && t('channelSetup.wrongShape')}>
              <Control
                autoComplete="off"
                spellCheck={false}
                value={input[key] ?? ''}
                placeholder={example}
                onChange={(event) => setInput({ ...input, [key]: event.target.value })}
                onBlur={() => setLeft((keys) => (keys.includes(key) ? keys : [...keys, key]))}
              />
            </Field>
          )
        })}

        {error && <Notice tone="bad" title={t('channelSetup.notConnected', { channel })}>{error}</Notice>}
      </form>
    </Dialog>
  )
}
