import * as React from 'react'
import { ChevronDown, Eye, EyeOff, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/utils'
import { IconButton } from './button'

const control = [
  'w-full rounded-ctl border border-edge bg-card px-3 text-sm text-ink transition-colors',
  'focus-visible:outline-offset-0 disabled:cursor-not-allowed disabled:opacity-55 aria-[invalid=true]:border-bad',
].join(' ')

interface FieldProps {
  label: React.ReactNode
  hint?: React.ReactNode
  error?: React.ReactNode
  className?: string
  /** One input, select or textarea. */
  children: React.ReactElement<{ id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }>
}

export function Field({ label, hint, error, className, children }: FieldProps) {
  const ownId = React.useId()
  const id = children.props.id ?? ownId
  const note = error || hint
  return (
    <div className={cn('min-w-0', className)}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-ink">{label}</label>
      {React.cloneElement(children, {
        id,
        'aria-describedby': note ? `${id}-note` : undefined,
        'aria-invalid': error ? true : undefined,
      })}
      {note && (
        <div id={`${id}-note`} role={error ? 'alert' : undefined} className={cn('mt-1.5 text-sm', error ? 'text-bad' : 'text-soft')}>
          {note}
        </div>
      )}
    </div>
  )
}

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => <input ref={ref} className={cn(control, 'h-[38px]', className)} {...props} />,
)
Input.displayName = 'Input'

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => <textarea ref={ref} className={cn(control, 'resize-none py-2', className)} {...props} />,
)
Textarea.displayName = 'Textarea'

export function Select({ className, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={cn('relative block min-w-0', className)}>
      <select className={cn(control, 'h-[38px] appearance-none truncate pr-9')} {...props} />
      <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-soft" />
    </span>
  )
}

/** A key or password: hidden until the person asks to see it. */
export function SecretInput({ className, ...props }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const { t } = useTranslation()
  const [shown, setShown] = React.useState(false)
  return (
    <span className={cn('relative block', className)}>
      <Input type={shown ? 'text' : 'password'} spellCheck={false} autoComplete="off" className="pr-11" {...props} />
      <IconButton
        icon={shown ? EyeOff : Eye}
        label={t(shown ? 'common.hide' : 'common.show')}
        aria-pressed={shown}
        onClick={() => setShown(!shown)}
        className="absolute right-[3px] top-[3px]"
      />
    </span>
  )
}

type SearchInputProps = React.InputHTMLAttributes<HTMLInputElement> & { placeholder: string }

export function SearchInput({ className, ...props }: SearchInputProps) {
  return (
    <span className={cn('relative block min-w-0', className)}>
      <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-soft" />
      <Input type="text" aria-label={props.placeholder} className="pl-9" {...props} />
    </span>
  )
}
