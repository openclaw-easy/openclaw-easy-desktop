import { useCallback, useEffect, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useToast } from '../../../contexts/ToastContext'
import { loadBrowser, openBrowserToSignIn, setBrowserEnabled, type AssistantBrowser } from '../../../lib/browser'
import { useGatewayRequest } from '../../../gateway/app-gateway'
import { errorMessage } from '../../../gateway/gateway-client'
import { Button } from '../../ui/button'
import { Switch } from '../../ui/choice'
import { Notice } from '../../ui/notice'
import { Page, Row, Rows, Section } from '../../ui/page'
import { Loading } from '../../ui/states'
import { OfflineNote } from '../OfflineNote'

export function BrowserSection() {
  const { t } = useTranslation()
  const { addToast } = useToast()
  const request = useGatewayRequest()
  const [browser, setBrowser] = useState<AssistantBrowser | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!request) return
    try {
      setBrowser(await loadBrowser(request))
      setError(null)
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [request])

  useEffect(() => void load(), [load])

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    try {
      await action()
      await load()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Page title={t('nav.browser')} subtitle={t('browser.subtitle')}>
      {!request && <OfflineNote />}
      {request && error && (
        <Notice tone="bad" title={t('browser.failed')} actions={<Button size="sm" onClick={load}>{t('common.tryAgain')}</Button>}>{error}</Notice>
      )}
      {request && !browser && !error && <Loading />}

      {request && browser && (
        <>
          <Rows>
            <Row
              title={t('browser.on')}
              text={
                !browser.enabled ? t('browser.disabledHint')
                : browser.detected && t('browser.detected', { name: browser.detected[0].toUpperCase() + browser.detected.slice(1) })
              }
              actions={
                <Switch
                  checked={browser.enabled}
                  label={t('browser.on')}
                  disabled={busy}
                  onChange={(on) => run(() => setBrowserEnabled(request, on))}
                />
              }
            />
          </Rows>

          {browser.enabled && !browser.detected && (
            <Notice tone="warn" actions={<Button size="sm" onClick={load}>{t('common.tryAgain')}</Button>}>{t('browser.noneDetected')}</Notice>
          )}
          {browser.enabled && browser.detected && (
            <Section title={t('browser.signInTitle')}>
              <p className="max-w-[75ch] text-sm">{t('browser.signInDesc')}</p>
              <Button
                icon={ExternalLink}
                busy={busy}
                onClick={() =>
                  run(async () => {
                    await openBrowserToSignIn(request)
                    addToast(t('browser.opened'), 'success', 6000)
                  })
                }
              >
                {t('browser.signIn')}
              </Button>
            </Section>
          )}
        </>
      )}
    </Page>
  )
}
