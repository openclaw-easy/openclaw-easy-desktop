import * as React from 'react'
import { ChevronDown, type LucideIcon } from 'lucide-react'
import { cn } from '../../lib/utils'

interface DisclosureProps {
  icon?: LucideIcon
  title: React.ReactNode
  text?: React.ReactNode
  /** State or facts, at the right. */
  badge?: React.ReactNode
  open: boolean
  onToggle: () => void
  children: React.ReactNode
}

/** A card that opens to show what belongs to it. */
export function Disclosure({ icon: Icon, title, text, badge, open, onToggle, children }: DisclosureProps) {
  const id = React.useId()
  return (
    <section className={cn('rounded-card border bg-card transition-colors', open ? 'border-edge' : 'hover:border-edge')}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
        className="flex w-full items-center gap-4 rounded-card px-5 py-4 text-left"
      >
        {Icon && <Icon aria-hidden className="h-5 w-5 shrink-0 text-soft" />}
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-ink">{title}</span>
          {text && <span className="mt-0.5 block text-sm text-soft">{text}</span>}
        </span>
        {badge}
        <ChevronDown aria-hidden className={cn('h-4 w-4 shrink-0 text-soft transition-transform', open && 'rotate-180')} />
      </button>
      <div id={id} hidden={!open} className="space-y-4 border-t px-5 py-5">{open && children}</div>
    </section>
  )
}

/** Details most people never need, behind a line of text. */
export function More({ summary, open, children }: { summary: React.ReactNode; open?: boolean; children: React.ReactNode }) {
  return (
    <details open={open} className="group text-sm">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded font-semibold text-sea [&::-webkit-details-marker]:hidden">
        <ChevronDown aria-hidden className="h-4 w-4 -rotate-90 transition-transform group-open:rotate-0" />
        {summary}
      </summary>
      <div className="mt-3 space-y-4">{children}</div>
    </details>
  )
}
