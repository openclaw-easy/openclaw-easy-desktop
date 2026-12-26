import React from 'react'
import { Loader2, Mic, Volume2, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/utils'
import { Button, IconButton } from '../ui/button'

interface TalkModeOverlayProps {
  status: 'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking'
  error: string | null
  onToggleListening: () => void
  onClose: () => void
  onGoToVoiceSettings: () => void
}

const TEXTS = {
  idle: 'chat.tapMicOrSpeak',
  listening: 'chat.listening',
  transcribing: 'chat.transcribing',
  thinking: 'chat.thinking',
  speaking: 'chat.speaking',
}

/** Talking instead of typing. It stands above the message box, which keeps working. */
export function TalkModeOverlay({ status, error, onToggleListening, onClose, onGoToVoiceSettings }: TalkModeOverlayProps) {
  const { t } = useTranslation()
  const listening = status === 'listening'
  const busy = status === 'transcribing' || status === 'thinking'
  const label = t(listening ? 'chat.doneSpeaking' : 'chat.startListening')
  return (
    <div className="flex items-center gap-4 rounded-panel border bg-card px-4 py-3">
      <button
        type="button"
        onClick={onToggleListening}
        title={label}
        aria-label={label}
        className={cn(
          'flex h-12 w-12 shrink-0 items-center justify-center rounded-full border transition-colors',
          listening ? 'border-sea bg-sea text-card' : 'border-edge text-ink hover:bg-well',
        )}
      >
        <Mic aria-hidden className={cn('h-5 w-5', listening && 'animate-pulse')} />
      </button>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {error ? (
          <>
            <p role="alert" className="min-w-0 flex-1 text-bad">{error}</p>
            <Button
              size="sm"
              onClick={() => {
                onGoToVoiceSettings()
                onClose()
              }}
            >
              {t('chat.openVoiceSettings')}
            </Button>
          </>
        ) : (
          <p role="status" className={cn('flex items-center gap-2', status === 'idle' ? 'text-soft' : 'font-semibold text-sea')}>
            {busy && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
            {status === 'speaking' && <Volume2 aria-hidden className="h-4 w-4" />}
            {t(TEXTS[status])}
          </p>
        )}
      </div>
      <IconButton icon={X} label={t('chat.closeTalkMode')} onClick={onClose} />
    </div>
  )
}
