import * as React from 'react'
import { AlertTriangle, CheckCircle2, Info, Loader2, X, XCircle, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/utils'
import { IconButton } from './button'

export type Tone = 'info' | 'ok' | 'warn' | 'bad'

const TONES: Record<Tone, { icon: LucideIcon; color: string; surface: string }> = {
  info: { icon: Info, color: 'text-sea', surface: 'bg-sea-tint' },
  ok: { icon: CheckCircle2, color: 'text-ok', surface: 'bg-ok-tint' },
  warn: { icon: AlertTriangle, color: 'text-warn', surface: 'bg-warn-tint' },
  bad: { icon: XCircle, color: 'text-bad', surface: 'bg-bad-tint' },
}

export function ToneIcon({ tone, className }: { tone: Tone; className?: string }) {
  const { icon: Icon, color } = TONES[tone]
  return <Icon aria-hidden className={cn('h-[18px] w-[18px] shrink-0', color, className)} />
}

interface NoticeProps {
  tone: Tone
  title?: React.ReactNode
  children?: React.ReactNode
  /** Buttons. They stand below the text, or beside it with `inline`. */
  actions?: React.ReactNode
  inline?: boolean
  /** Work is going on: a turning circle instead of the sign. */
  busy?: boolean
  onClose?: () => void
  /** `none` when the text is part of the page and not news. */
  role?: 'alert' | 'status' | 'none'
  className?: string
}

/** Something the app says to the person, in a speech bubble. */
export function Notice({ tone, title, children, actions, inline, busy, onClose, role, className }: NoticeProps) {
  const { t } = useTranslation()
  const { icon, color, surface } = TONES[tone]
  const Icon = busy ? Loader2 : icon
  const spoken = role ?? (tone === 'bad' ? 'alert' : 'status')
  return (
    <div
      role={spoken === 'none' ? undefined : spoken}
      className={cn('flex gap-3 rounded-say px-4 py-3 text-sm text-body', inline ? 'items-center' : 'items-start', surface, className)}
    >
      <div className={cn('min-w-0 flex-1', inline && 'flex flex-wrap items-center justify-between gap-x-5 gap-y-2')}>
        <div className="flex min-w-0 items-start gap-3">
          <Icon aria-hidden className={cn('mt-px h-[18px] w-[18px] shrink-0', color, busy && 'animate-spin')} />
          <div className="min-w-0">
            {title && <p className="font-semibold text-ink">{title}</p>}
            {children && <div className="whitespace-pre-line">{children}</div>}
          </div>
        </div>
        {actions && <div className={cn('flex flex-wrap items-center gap-2', inline ? 'ml-auto' : 'ml-[30px] mt-2.5')}>{actions}</div>}
      </div>
      {onClose && <IconButton icon={X} label={t('common.close')} onClick={onClose} className="-my-1 -mr-2" />}
    </div>
  )
}

/** The state of one thing, in a word or two. */
export function Status({ tone, busy, children }: { tone: Tone | 'off'; busy?: boolean; children: React.ReactNode }) {
  const color = tone === 'off' ? 'text-soft' : TONES[tone].color
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-sm font-semibold', color)}>
      {busy ? (
        <Loader2 aria-hidden className="h-3.5 w-3.5 shrink-0 animate-spin" />
      ) : (
        <span aria-hidden className={cn('h-2 w-2 shrink-0 rounded-full', tone === 'off' ? 'border border-current' : 'bg-current')} />
      )}
      {children}
    </span>
  )
}

/** A fact about one thing, such as "Popular" or a version. */
export function Badge({ tone, children }: { tone?: Tone; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold',
        tone ? [TONES[tone].surface, TONES[tone].color] : 'bg-well text-soft',
      )}
    >
      {children}
    </span>
  )
}
