import * as React from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '../../lib/utils'

interface PageProps {
  title: React.ReactNode
  subtitle?: React.ReactNode
  /** Controls for the whole page, at the right of the title. */
  actions?: React.ReactNode
  /** The page lays out its own area below the header, up to the edges. */
  bare?: boolean
  children: React.ReactNode
}

/** Every page: one title, one sentence about it, and the content below at the same width. */
export function Page({ title, subtitle, actions, bare = false, children }: PageProps) {
  return (
    <div className="flex h-full flex-col">
      <header className={cn('window-drag gutter shrink-0 overflow-hidden px-8 pb-5 pt-6', bare && 'border-b')}>
        <div className={cn('mx-auto flex justify-between gap-6', subtitle ? 'items-start' : 'items-center', !bare && 'max-w-page')}>
          <div className="min-w-0">
            <h1 className="text-2xl">{title}</h1>
            {subtitle && <p className="mt-0.5 text-sm text-soft">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2 pt-0.5">{actions}</div>}
        </div>
      </header>
      {bare ? (
        <div className="min-h-0 flex-1">{children}</div>
      ) : (
        <div className="gutter relative min-h-0 flex-1 overflow-y-auto px-8 pb-10 pt-1">
          <div className="mx-auto max-w-page space-y-7">{children}</div>
        </div>
      )}
    </div>
  )
}

interface SectionProps {
  title: React.ReactNode
  text?: React.ReactNode
  actions?: React.ReactNode
  className?: string
  children?: React.ReactNode
}

/** A part of a page with its own heading. */
export function Section({ title, text, actions, className, children }: SectionProps) {
  const id = React.useId()
  return (
    <section aria-labelledby={id} className={cn('space-y-3', className)}>
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 id={id} className="text-lg">{title}</h2>
          {text && <p className="mt-0.5 text-sm text-soft">{text}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  )
}

/** A surface for things that belong together. */
export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-card border bg-card p-5', className)} {...props} />
}

/** Rows in one card with lines between them. */
export function Rows({ className, ...props }: React.HTMLAttributes<HTMLUListElement>) {
  return <ul className={cn('divide-y rounded-card border bg-card', className)} {...props} />
}

interface RowProps {
  title: React.ReactNode
  text?: React.ReactNode
  /** A sign or picture in front. */
  mark?: React.ReactNode
  icon?: LucideIcon
  /** State or facts, next to the title. */
  badge?: React.ReactNode
  actions?: React.ReactNode
  className?: string
  /** Shown below the row, at its full width. */
  children?: React.ReactNode
}

export function Row({ title, text, mark, icon: Icon, badge, actions, className, children }: RowProps) {
  return (
    <li className={cn('px-5 py-3.5', className)}>
      <div className="flex items-center justify-between gap-5">
        <div className="flex min-w-0 items-center gap-3.5">
          {mark ?? (Icon && <Icon aria-hidden className="h-5 w-5 shrink-0 self-start text-soft" />)}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="min-w-0 break-words font-semibold text-ink">{title}</span>
              {badge}
            </div>
            {text && <div className="mt-0.5 text-sm text-soft">{text}</div>}
          </div>
        </div>
        {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
      </div>
      {children}
    </li>
  )
}
