import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '../ui/button'
import { Loading } from '../ui/states'
import { ToneIcon } from '../ui/notice'

export function Done({ title, next, onClose }: { title: string; next: string; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="flex items-start gap-3">
      <ToneIcon tone="ok" className="mt-0.5 h-6 w-6" />
      <div role="status">
        <p className="text-base font-semibold text-ink">{title}</p>
        <p className="mt-1">{next}</p>
        <Button variant="primary" className="mt-5" onClick={onClose}>{t('channelSetup.done')}</Button>
      </div>
    </div>
  )
}

/** For setups the assistant leads, while there is no connection to it. */
export function StartFirst({ text, assistantRunning, onStartAssistant }: {
  text: string
  assistantRunning: boolean
  onStartAssistant: () => Promise<void>
}) {
  const { t } = useTranslation()
  const [starting, setStarting] = useState(false)
  if (assistantRunning || starting) return <Loading>{t('channelSetup.assistantStarting')}</Loading>
  const start = () => {
    setStarting(true)
    void onStartAssistant().finally(() => setStarting(false))
  }
  return (
    <>
      <p>{text}</p>
      <Button variant="primary" className="mt-5" onClick={start}>{t('home.start')}</Button>
    </>
  )
}

/** An answer that leads straight to the next step. */
export function AnswerButton({ title, text, onClick }: { title: string; text?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-4 rounded-card border bg-card px-4 py-3.5 text-left transition-colors hover:border-edge"
    >
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-ink">{title}</span>
        {text && <span className="mt-0.5 block text-sm text-soft">{text}</span>}
      </span>
      <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-soft" />
    </button>
  )
}
