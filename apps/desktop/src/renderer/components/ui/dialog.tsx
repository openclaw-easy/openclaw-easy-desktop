import * as React from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useEscapeKey } from '../../hooks/useEscapeKey'
import { cn } from '../../lib/utils'
import { Button, IconButton } from './button'

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

const WIDTHS = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl' }

interface DialogProps {
  open: boolean
  onClose: () => void
  title: React.ReactNode
  /** One or two sentences below the title. */
  text?: React.ReactNode
  /** Shown before the title. */
  mark?: React.ReactNode
  width?: keyof typeof WIDTHS
  /** Buttons at the bottom right. The one that does it comes last. */
  actions?: React.ReactNode
  /** Escape, the cross and a click outside close the dialog. Off while work is going on. */
  dismissable?: boolean
  /** Off for forms, where a click outside would throw away what was typed. */
  closeOnBackdropClick?: boolean
  /** Takes the focus on opening instead of the first control. */
  initialFocus?: React.RefObject<HTMLElement | null>
  children?: React.ReactNode
}

export function Dialog({
  open,
  onClose,
  title,
  text,
  mark,
  width = 'sm',
  actions,
  dismissable = true,
  closeOnBackdropClick = true,
  initialFocus,
  children,
}: DialogProps) {
  const { t } = useTranslation()
  const id = React.useId()
  const shell = React.useRef<HTMLDivElement>(null)

  useEscapeKey(onClose, open && dismissable)

  React.useEffect(() => {
    if (!open) return
    const before = document.activeElement
    const controls = [...(shell.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])]
    const first = controls.find((control) => !control.hasAttribute('data-dialog-close'))
    ;(initialFocus?.current ?? first ?? shell.current)?.focus({ preventScroll: true })
    return () => {
      if (before instanceof HTMLElement) before.focus()
    }
  }, [open])

  // Tab stays inside the dialog, also when the focused button was just switched off.
  React.useEffect(() => {
    if (!open) return
    const onTab = (event: KeyboardEvent) => {
      const active = document.activeElement
      const inside = active !== shell.current && shell.current?.contains(active)
      if (event.key !== 'Tab' || (!inside && active !== shell.current && active?.closest('[role="dialog"]'))) return
      const controls = [...(shell.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])]
      const edge = event.shiftKey ? controls[0] : controls.at(-1)
      if (inside && active !== edge) return
      event.preventDefault()
      ;(event.shiftKey ? controls.at(-1) : controls[0])?.focus()
    }
    window.addEventListener('keydown', onTab)
    return () => window.removeEventListener('keydown', onTab)
  }, [open])

  if (!open) return null
  return createPortal(
    <div
      role="presentation"
      className="dialog-backdrop fixed inset-0 z-50 flex animate-fade items-center justify-center bg-[rgb(4_16_25/0.6)] p-6"
      onMouseDown={(event) => {
        if (dismissable && closeOnBackdropClick && event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={shell}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={text ? `${id}-text` : undefined}
        tabIndex={-1}
        className={cn('flex max-h-full w-full animate-rise flex-col rounded-panel border bg-card shadow-float', WIDTHS[width])}
      >
        <div className="flex items-start gap-3.5 px-6 pb-1 pt-5">
          {mark}
          <div className="min-w-0 flex-1">
            <h2 id={`${id}-title`} className="text-xl">{title}</h2>
            {text && <div id={`${id}-text`} className="mt-1.5 text-sm text-body">{text}</div>}
          </div>
          {dismissable && (
            <IconButton icon={X} label={t('common.close')} onClick={onClose} data-dialog-close className="-mr-2 -mt-1" />
          )}
        </div>
        {children && <div className="relative min-h-0 flex-1 overflow-y-auto px-6 pb-1 pt-4">{children}</div>}
        {actions ? <div className="flex flex-wrap items-center justify-end gap-2.5 px-6 pb-5 pt-5">{actions}</div> : <div className="h-5 shrink-0" />}
      </div>
    </div>,
    document.body,
  )
}

interface ConfirmDialogProps {
  open: boolean
  title: React.ReactNode
  text: React.ReactNode
  /** The verb for what happens, such as "Delete". */
  confirm: React.ReactNode
  /** Off for steps that can be taken back. */
  danger?: boolean
  busy?: boolean
  /** Off while the step is not possible; the text says why. */
  disabled?: boolean
  onConfirm: () => void
  onClose: () => void
  children?: React.ReactNode
}

/** Asks before something that is hard to take back. Cancel has the focus. */
export function ConfirmDialog({ open, title, text, confirm, danger = true, busy = false, disabled, onConfirm, onClose, children }: ConfirmDialogProps) {
  const { t } = useTranslation()
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      text={text}
      dismissable={!busy}
      actions={
        <>
          <Button disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant={danger ? 'danger' : 'primary'} busy={busy} disabled={disabled} onClick={onConfirm}>{confirm}</Button>
        </>
      }
    >
      {children}
    </Dialog>
  )
}
