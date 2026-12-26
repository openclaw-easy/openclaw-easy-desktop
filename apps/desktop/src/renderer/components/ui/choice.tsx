import * as React from 'react'
import { Check, type LucideIcon } from 'lucide-react'
import { cn } from '../../lib/utils'
import { nextChoice } from '../../lib/nextChoice'

interface SwitchProps {
  checked: boolean
  /** What is switched, for screen readers. */
  label: string
  disabled?: boolean
  onChange: (checked: boolean) => void
}

/** Not `disabled` while something is saved: that would take the keyboard focus away. */
export function Switch({ checked, label, disabled, onChange }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={cn(
        'relative h-6 w-[42px] shrink-0 rounded-full border transition-colors duration-150 aria-disabled:opacity-45',
        checked ? 'border-sea bg-sea' : 'border-edge bg-well',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'absolute top-[3px] h-4 w-4 rounded-full transition-[left] duration-150 ease-sea',
          checked ? 'left-[21px] bg-card' : 'left-[3px] bg-edge',
        )}
      />
    </button>
  )
}

interface CheckboxProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  children: React.ReactNode
}

export function Checkbox({ children, className, ...props }: CheckboxProps) {
  return (
    <label className={cn('flex items-start gap-2.5 text-sm text-body', className)}>
      <span className="relative mt-0.5 h-[18px] w-[18px] shrink-0">
        <input
          type="checkbox"
          className="peer h-full w-full appearance-none rounded-[5px] border border-edge bg-card checked:border-sea checked:bg-sea disabled:opacity-45"
          {...props}
        />
        <Check aria-hidden strokeWidth={3.5} className="pointer-events-none absolute inset-0.5 h-3.5 w-3.5 text-card opacity-0 peer-checked:opacity-100" />
      </span>
      <span className="min-w-0">{children}</span>
    </label>
  )
}

interface Option<T extends string> {
  value: T
  label: React.ReactNode
  /** For screen readers, when the label is only a picture. */
  name?: string
  icon?: LucideIcon
}

interface GroupProps<T extends string, O> {
  label: string
  options: readonly O[]
  value: T | null
  disabled?: boolean
  onChange: (value: T) => void
  className?: string
}

/** A group is one tab stop; the arrow keys move inside it. */
function useArrowKeys<T extends string>(options: readonly { value: T }[], value: T | null, onMove?: (value: T) => void) {
  const values = options.map((option) => option.value)
  const stop = value !== null && values.includes(value) ? value : values[0]
  return {
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
      const choices = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-choice]')]
      const next = nextChoice(choices, choices.find((choice) => choice === event.target) ?? null, event.key)
      if (next === null) return
      event.preventDefault()
      next.focus()
      onMove?.(values[choices.indexOf(next)])
    },
    tabIndex: (own: T) => (own === stop ? 0 : -1),
  }
}

interface SegmentedProps<T extends string> extends GroupProps<T, Option<T>> {
  /** `tabs` when the choice changes what is shown below, `choice` when it is a setting or a filter. */
  as?: 'tabs' | 'choice'
}

export function Segmented<T extends string>({ label, options, value, disabled, onChange, className, as = 'choice' }: SegmentedProps<T>) {
  const { onKeyDown, tabIndex } = useArrowKeys(options, value, onChange)
  const tabs = as === 'tabs'
  return (
    <div
      role={tabs ? 'tablist' : 'radiogroup'}
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn('inline-flex max-w-full flex-wrap gap-0.5 rounded-ctl border bg-well p-[3px]', className)}
    >
      {options.map(({ value: own, label: text, name, icon: Icon }) => {
        const chosen = own === value
        return (
          <button
            key={own}
            type="button"
            data-choice
            role={tabs ? 'tab' : 'radio'}
            aria-selected={tabs ? chosen : undefined}
            aria-checked={tabs ? undefined : chosen}
            aria-label={name}
            title={name}
            tabIndex={tabIndex(own)}
            disabled={disabled}
            onClick={() => onChange(own)}
            className={cn(
              'inline-flex min-h-[30px] items-center gap-1.5 rounded-[7px] border px-3 text-sm font-semibold transition-colors duration-150 disabled:opacity-45',
              chosen ? 'border-sea bg-card text-ink' : 'border-transparent text-soft hover:text-ink',
            )}
          >
            {Icon && <Icon aria-hidden className="h-4 w-4" />}
            {text}
          </button>
        )
      })}
    </div>
  )
}

export interface ChoiceOption<T extends string> {
  value: T
  title: React.ReactNode
  text?: React.ReactNode
  /** A picture in front of the title, such as a company's sign. */
  mark?: React.ReactNode
  badge?: React.ReactNode
}

/** Cards of which one is chosen. A choice can take effect at once, so the arrow keys only move and Space chooses. */
export function Choices<T extends string>({ label, options, value, disabled, onChange, className }: GroupProps<T, ChoiceOption<T>>) {
  const { onKeyDown, tabIndex } = useArrowKeys(options, value)
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className={cn('grid gap-2.5', className)}>
      {options.map(({ value: own, title, text, mark, badge }) => {
        const chosen = own === value
        return (
          <button
            key={own}
            type="button"
            data-choice
            role="radio"
            aria-checked={chosen}
            tabIndex={tabIndex(own)}
            disabled={disabled}
            onClick={() => onChange(own)}
            className={cn(
              'flex min-w-0 items-start gap-3 rounded-card border p-3.5 text-left transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60',
              chosen ? 'border-sea bg-sea-tint shadow-[inset_0_0_0_1px_rgb(var(--sea))]' : 'border-line bg-card enabled:hover:border-edge',
            )}
          >
            <span aria-hidden className={cn('mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border', chosen ? 'border-sea' : 'border-edge')}>
              {chosen && <span className="h-2.5 w-2.5 rounded-full bg-sea" />}
            </span>
            {mark}
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base font-semibold leading-snug text-ink">
                {title}
                {badge}
              </span>
              {text && <span className="mt-0.5 block text-sm text-soft">{text}</span>}
            </span>
          </button>
        )
      })}
    </div>
  )
}
