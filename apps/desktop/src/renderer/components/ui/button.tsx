import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { Loader2, type LucideIcon } from 'lucide-react'
import { cn } from '../../lib/utils'

const buttonStyles = cva(
  [
    'inline-flex shrink-0 items-center justify-center rounded-ctl border text-center font-semibold leading-tight',
    'transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45 aria-busy:opacity-80',
  ],
  {
    variants: {
      variant: {
        primary: 'border-transparent bg-coral text-coral-ink enabled:hover:bg-coral-hover',
        secondary: 'border-edge bg-card text-ink enabled:hover:bg-well',
        quiet: 'border-transparent text-body enabled:hover:bg-edge/15 enabled:hover:text-ink',
        danger: 'border-transparent bg-bad-solid text-white enabled:hover:brightness-110',
        quietDanger: 'border-transparent text-bad enabled:hover:bg-bad-tint',
      },
      size: {
        sm: 'min-h-8 gap-1.5 px-3 py-1 text-sm',
        md: 'min-h-[38px] gap-2 px-4 py-1.5 text-sm',
        lg: 'min-h-[46px] gap-2.5 px-6 py-2 text-base',
      },
    },
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
)

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonStyles> {
  icon?: LucideIcon
  /** Shows that the button's work is going on, and takes no more clicks. */
  busy?: boolean
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, icon, busy = false, disabled, children, type = 'button', ...props }, ref) => {
    const Icon = busy ? Loader2 : icon
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || busy}
        aria-busy={busy || undefined}
        className={cn(buttonStyles({ variant, size }), className)}
        {...props}
      >
        {Icon && <Icon aria-hidden className={cn('shrink-0', size === 'lg' ? 'h-5 w-5' : 'h-4 w-4', busy && 'animate-spin')} />}
        {children}
      </button>
    )
  },
)
Button.displayName = 'Button'

interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'title' | 'children'> {
  icon: LucideIcon
  /** What the button does; also its tooltip. */
  label: string
  /** The tooltip, when the label also says what the button belongs to. */
  tooltip?: string
  danger?: boolean
  busy?: boolean
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ icon, label, tooltip = label, danger, busy = false, disabled, className, type = 'button', ...props }, ref) => {
    const Icon = busy ? Loader2 : icon
    return (
      <button
        ref={ref}
        type={type}
        aria-label={label}
        title={tooltip}
        disabled={disabled || busy}
        className={cn(
          'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl text-soft transition-colors duration-150',
          'disabled:cursor-not-allowed disabled:opacity-45',
          danger ? 'enabled:hover:bg-bad-tint enabled:hover:text-bad' : 'enabled:hover:bg-edge/15 enabled:hover:text-ink',
          className,
        )}
        {...props}
      >
        <Icon aria-hidden className={cn('h-[18px] w-[18px]', busy && 'animate-spin')} />
      </button>
    )
  },
)
IconButton.displayName = 'IconButton'

/** An action inside a sentence, or a small jump to another page. */
export function TextButton({ className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn('rounded text-left font-semibold text-sea underline-offset-2 hover:underline disabled:opacity-45', className)}
      {...props}
    />
  )
}
