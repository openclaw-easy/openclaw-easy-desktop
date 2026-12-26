import { useState } from 'react'
import { Play } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useStore } from 'zustand'
import { useAssistant } from '../../contexts/AssistantContext'
import { gateway } from '../../gateway/app-gateway'
import { Button } from '../ui/button'
import { Notice } from '../ui/notice'
import { startupMessage } from './startupMessage'

/** For what only works while the assistant runs: says so, starts it, and says when that failed. */
export function OfflineNote({ children }: { children?: string }) {
  const { t } = useTranslation()
  const { status, start, openDoctor } = useAssistant()
  const [asked, setAsked] = useState(false)
  const connecting = useStore(gateway.state, ({ status }) => status !== 'offline' && status !== 'ready')
  const starting = asked || connecting || status.status === 'starting'
  const startup = startupMessage(status)
  const failure = !starting && startup?.tone === 'error' ? startup : null

  const press = () => {
    setAsked(true)
    void start().finally(() => setAsked(false))
  }

  return (
    <Notice
      tone={failure ? 'bad' : 'info'}
      inline
      actions={
        <>
          {failure && <Button size="sm" onClick={openDoctor}>{t('startup.openDoctor')}</Button>}
          {failure?.action !== 'doctor' && (
            <Button size="sm" icon={Play} busy={starting} onClick={press}>
              {t(starting ? 'common.launching' : failure ? 'common.tryAgain' : 'home.start')}
            </Button>
          )}
        </>
      }
    >
      {failure || (starting && startup?.tone === 'progress') ? t(startup!.key) : children ?? t('common.startAssistantFirst')}
    </Notice>
  )
}
