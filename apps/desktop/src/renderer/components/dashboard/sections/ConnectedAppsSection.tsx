import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Loader2, Plug } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useToast } from '../../../contexts/ToastContext'
import {
  connectApp,
  disconnectApp,
  loadConnectedApps,
  testApp,
  type App,
  type ConnectedApp,
  type ConnectedApps,
} from '../../../lib/connectedApps'
import { useGatewayRequest } from '../../../gateway/app-gateway'
import { errorMessage } from '../../../gateway/gateway-client'
import { Button } from '../../ui/button'
import { ConfirmDialog, Dialog } from '../../ui/dialog'
import { Notice, Status } from '../../ui/notice'
import { Page, Row, Rows, Section } from '../../ui/page'
import { Loading } from '../../ui/states'
import { OfflineNote } from '../OfflineNote'

type Question = { kind: 'connect'; app: App } | { kind: 'disconnect'; entry: ConnectedApp }

const STATE_TONES = { connected: 'ok', waiting: 'info', signIn: 'warn', off: 'off' } as const

export function ConnectedAppsSection() {
  const { t } = useTranslation()
  const { addToast } = useToast()
  const request = useGatewayRequest()
  const [apps, setApps] = useState<ConnectedApps | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null)
  const [question, setQuestion] = useState<Question | null>(null)

  const load = useCallback(async () => {
    if (!request) return
    try {
      setApps(await loadConnectedApps(request))
      setError(null)
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [request])

  useEffect(() => void load(), [load])

  // The sign-in ends in the user's browser, so the page has to ask for the result.
  const signInOpen = apps?.connected.some(({ state }) => state === 'waiting' || state === 'signIn') ?? false
  useEffect(() => {
    if (!signInOpen) return
    const timer = setInterval(load, 5000)
    return () => clearInterval(timer)
  }, [signInOpen, load])

  const run = async (app: App, action: () => Promise<void>) => {
    setBusy(app.id)
    setFailed(null)
    try {
      await action()
    } catch (err) {
      setFailed({ id: app.id, message: errorMessage(err) })
    } finally {
      setQuestion(null)
      await load()
      setBusy(null)
    }
  }

  const connect = (app: App) =>
    run(app, async () => {
      const signInPage = await connectApp(request!, app)
      if (signInPage) await window.electronAPI.openExternal(signInPage)
    })

  const test = (app: App) =>
    run(app, async () => {
      await testApp(request!, app)
      addToast(t('apps.testWorked', { name: app.name }), 'success', 5000)
    })

  const row = (app: App, state: ReactNode, actions: ReactNode) => (
    <Row
      key={app.id}
      icon={Plug}
      title={app.name}
      badge={state}
      text={<span className="inline-block first-letter:uppercase">{t(`apps.data_${app.id}`)}</span>}
      actions={
        <>
          {busy === app.id && <Loader2 aria-hidden className="h-4 w-4 animate-spin text-soft" />}
          {actions}
        </>
      }
    >
      {failed?.id === app.id && <Notice tone="bad" className="mt-3">{t('common.failed', { message: failed.message })}</Notice>}
    </Row>
  )
  const button = (label: string, app: App, onClick: () => void, variant?: 'quietDanger') => (
    <Button size="sm" variant={variant} disabled={busy !== null} aria-label={`${label}: ${app.name}`} onClick={onClick}>{label}</Button>
  )

  return (
    <Page title={t('nav.apps')} subtitle={t('apps.subtitle')}>
      {!request && <OfflineNote />}
      {request && error !== null && (
        <Notice tone="bad" title={t('apps.loadFailed')} actions={<Button size="sm" onClick={load}>{t('common.tryAgain')}</Button>}>{error}</Notice>
      )}
      {request && !apps && error === null && <Loading />}

      {request && apps && (
        <>
          {apps.limited && <Notice tone="warn">{t('apps.limited')}</Notice>}

          {apps.connected.length > 0 && (
            <Section title={t('apps.yours')}>
              <Rows>
                {apps.connected.map((entry) =>
                  row(
                    entry.app,
                    <Status tone={STATE_TONES[entry.state]} busy={entry.state === 'waiting'}>{t(`apps.state_${entry.state}`)}</Status>,
                    <>
                      {entry.state === 'connected' && button(t('apps.test'), entry.app, () => void test(entry.app))}
                      {(entry.state === 'waiting' || entry.state === 'signIn') && button(t('apps.signIn'), entry.app, () => void connect(entry.app))}
                      {button(t('apps.disconnect'), entry.app, () => setQuestion({ kind: 'disconnect', entry }), 'quietDanger')}
                    </>,
                  ),
                )}
              </Rows>
            </Section>
          )}

          {apps.available.length > 0 && (
            <Section title={t('apps.available')}>
              <Rows>
                {apps.available.map((app) => row(app, null, button(t('common.connect'), app, () => setQuestion({ kind: 'connect', app }))))}
              </Rows>
            </Section>
          )}

          {apps.others.length > 0 && (
            <Section title={t('apps.others')}>
              <p className="text-sm">{apps.others.join(', ')}</p>
            </Section>
          )}
        </>
      )}

      {question?.kind === 'connect' && (
        <Dialog
          open
          title={t('apps.connectTitle', { name: question.app.name })}
          dismissable={busy === null}
          onClose={() => setQuestion(null)}
          actions={
            <>
              <Button disabled={busy !== null} onClick={() => setQuestion(null)}>{t('common.cancel')}</Button>
              <Button variant="primary" busy={busy !== null} onClick={() => void connect(question.app)}>{t('apps.goToSignIn')}</Button>
            </>
          }
        >
          <ul className="list-disc space-y-2.5 pl-5 text-sm marker:text-soft">
            {['canSee', 'canDo', 'who', 'model', 'signInNote'].map((line) => (
              <li key={line}>{t(`apps.${line}`, { name: question.app.name, data: t(`apps.data_${question.app.id}`) })}</li>
            ))}
          </ul>
        </Dialog>
      )}
      {question?.kind === 'disconnect' && (
        <ConfirmDialog
          open
          title={t('apps.disconnectTitle', { name: question.entry.app.name })}
          text={t('apps.disconnectBody', { name: question.entry.app.name })}
          confirm={t('apps.disconnect')}
          busy={busy !== null}
          onConfirm={() => void run(question.entry.app, () => disconnectApp(request!, question.entry))}
          onClose={() => setQuestion(null)}
        />
      )}
    </Page>
  )
}
