import * as React from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/utils'
import { BrandLobster } from './brand-lobster'

/** The page or a part of it is on its way. */
export function Loading({ children, className }: { children?: React.ReactNode; className?: string }) {
  const { t } = useTranslation()
  return (
    <p role="status" className={cn('flex items-center justify-center gap-2.5 py-10 text-sm text-soft', className)}>
      <Loader2 aria-hidden className="h-5 w-5 animate-spin" />
      {children ?? t('common.loading')}
    </p>
  )
}

/** The assistant's speech bubble; the lobster stands at its left. */
export function Bubble({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div className={cn('relative min-w-0 rounded-panel border bg-card', className)}>
      <span aria-hidden className="absolute -left-[7px] top-6 h-3 w-3 rotate-45 rounded-bl-[3px] border-b border-l bg-card" />
      {children}
    </div>
  )
}

interface EmptyProps {
  title: React.ReactNode
  text?: React.ReactNode
  action?: React.ReactNode
  className?: string
}

/** Nothing here yet: the lobster says what belongs here and how to begin. */
export function Empty({ title, text, action, className }: EmptyProps) {
  return (
    <div className={cn('mx-auto flex max-w-lg items-start gap-5 py-8', className)}>
      <BrandLobster size={56} className="shrink-0" />
      <Bubble className="px-5 py-4">
        <h2 className="text-lg">{title}</h2>
        {text && <p className="mt-1 text-sm text-soft">{text}</p>}
        {action && <div className="mt-3.5 flex flex-wrap gap-2">{action}</div>}
      </Bubble>
    </div>
  )
}
