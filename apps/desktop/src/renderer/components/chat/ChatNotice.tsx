import React from 'react'
import { Button } from '../ui/button'
import { Notice, type Tone } from '../ui/notice'

interface ChatNoticeProps {
  tone?: Tone
  children: React.ReactNode
  action?: { label: string; onClick: () => void }
  /** Leave out for something that has to be done first. */
  onDismiss?: () => void
}

/** Above the message box when something needs the user's attention. */
export function ChatNotice({ tone = 'warn', children, action, onDismiss }: ChatNoticeProps) {
  return (
    <Notice
      tone={tone}
      inline
      role="alert"
      onClose={onDismiss}
      actions={action && <Button size="sm" onClick={action.onClick}>{action.label}</Button>}
    >
      {children}
    </Notice>
  )
}
