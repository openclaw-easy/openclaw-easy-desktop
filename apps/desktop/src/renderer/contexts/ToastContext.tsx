import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button, IconButton } from '../components/ui/button'
import { ToneIcon, type Tone } from '../components/ui/notice'

type ToastType = 'success' | 'error' | 'info'

interface ToastAction {
  label: string
  onClick: () => void
}

interface Toast {
  id: number
  message: string
  type: ToastType
  action?: ToastAction
}

interface ToastContextValue {
  addToast(message: string, type: ToastType, duration?: number, action?: ToastAction): void
}

const ToastContext = createContext<ToastContextValue | null>(null)
const ToastListContext = createContext<{ toasts: Toast[]; dismiss: (id: number) => void }>({ toasts: [], dismiss: () => {} })

const TONES: Record<ToastType, Tone> = { success: 'ok', error: 'bad', info: 'info' }

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext)
  if (!context) throw new Error('useToast must be used within <ToastProvider>')
  return context
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const lastId = useRef(0)

  const dismiss = useCallback((id: number) => setToasts((current) => current.filter((toast) => toast.id !== id)), [])

  const addToast = useCallback((message: string, type: ToastType, duration = 10000, action?: ToastAction) => {
    const id = ++lastId.current
    setToasts((current) => [...current, { id, message, type, action }])
    setTimeout(() => dismiss(id), duration)
  }, [dismiss])

  return (
    <ToastContext.Provider value={useMemo(() => ({ addToast }), [addToast])}>
      <ToastListContext.Provider value={useMemo(() => ({ toasts, dismiss }), [toasts, dismiss])}>{children}</ToastListContext.Provider>
    </ToastContext.Provider>
  )
}

/** Short messages. They take their own room at the edge of the page, so they never cover a text or a button. */
export function Toasts() {
  const { t } = useTranslation()
  const { toasts, dismiss } = useContext(ToastListContext)
  return (
    <div aria-live="polite" className="toasts relative z-[60] flex shrink-0 flex-col items-center gap-2 px-6 [&:not(:empty)]:py-3">
      {toasts.map(({ id, message, type, action }) => (
        <div
          key={id}
          role={type === 'error' ? 'alert' : undefined}
          className="flex w-fit max-w-[640px] animate-rise items-center gap-3 rounded-card border border-edge bg-card py-1.5 pl-4 pr-2 text-sm text-ink"
        >
          <ToneIcon tone={TONES[type]} />
          <span className="min-w-0 whitespace-pre-line py-1">{message}</span>
          {action && (
            <Button size="sm" onClick={() => { action.onClick(); dismiss(id) }}>{action.label}</Button>
          )}
          <IconButton icon={X} label={t('common.close')} onClick={() => dismiss(id)} />
        </div>
      ))}
    </div>
  )
}
