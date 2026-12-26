import React from 'react'
import { Loader2 } from 'lucide-react'
import { MarkdownRenderer } from './MarkdownRenderer'

interface StreamingIndicatorProps {
  text: string
  /** What the assistant is doing while no text arrives. */
  activity: string
}

export function StreamingIndicator({ text, activity }: StreamingIndicatorProps) {
  return (
    <div className="w-fit max-w-full animate-rise rounded-say border bg-card px-4 py-3">
      {text && <MarkdownRenderer content={text} />}
      <div className={text ? 'mt-2 flex items-center gap-2' : 'flex items-center gap-2'}>
        <Loader2 aria-hidden className="h-4 w-4 animate-spin text-sea" />
        <span role="status" className="text-sm text-soft">{activity}</span>
      </div>
    </div>
  )
}
