import React, { memo } from 'react'
import { Clock, GraduationCap, Loader2, Puzzle, RotateCw, Wrench } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { FAILURE_TEXTS } from '../../gateway/answer-failure'
import type { ChatOffer, ChatRow } from '../../gateway/chat-rows'
import { attachmentMedia, type OutgoingMessage } from '../../gateway/chat-session'
import { toolLabels } from '../../gateway/tool-label'
import { Button, TextButton } from '../ui/button'
import { Notice, Status } from '../ui/notice'
import { MessageBubble } from './MessageBubble'

interface RowsProps {
  rows: ChatRow[]
  sessionKey: string
  onOpenOffer: (offer: ChatOffer) => void
  /** Set when the last question can be asked again. */
  onAskAgain?: () => void
}

/** What was said, as recorded by the assistant. */
export const ChatRows = memo(function ChatRows({ rows, sessionKey, onOpenOffer, onAskAgain }: RowsProps) {
  const { t } = useTranslation()
  return (
    <>
      {rows.map((row, index) => {
        if (row.kind === 'message') {
          return (
            <MessageBubble
              key={row.id}
              role={row.role}
              content={row.text}
              media={row.media}
              sessionKey={sessionKey}
              timestamp={row.timestamp}
              footer={row.offers?.map((offer, i) => <Offer key={i} offer={offer} onOpen={onOpenOffer} />)}
            />
          )
        }
        if (row.kind === 'tools') {
          return row.tools.length > 0 ? (
            <p key={row.id} className="flex items-start gap-2 px-1 text-sm text-soft">
              <Wrench aria-hidden className="mt-[3px] h-3.5 w-3.5 shrink-0" />
              {t('chat.usedTools', { tools: toolLabels(row.tools, t) })}
            </p>
          ) : null
        }
        if (row.kind === 'divider') {
          return (
            <div key={row.id} className="flex items-center gap-3 py-1 text-xs text-soft">
              <span className="flex-1 border-t" />
              {t(row.reason === 'reset' ? 'chat.conversationReset' : 'chat.conversationShortened')}
              <span className="flex-1 border-t" />
            </div>
          )
        }
        const isLast = index === rows.length - 1
        return (
          <Notice
            key={row.id}
            tone="bad"
            role="none"
            className="w-fit"
            actions={
              isLast && onAskAgain && <Button size="sm" icon={RotateCw} onClick={onAskAgain}>{t('common.retry')}</Button>
            }
          >
            {t(FAILURE_TEXTS[row.reason])}
            {row.text && <span className="mt-0.5 block text-soft">{row.text}</span>}
          </Notice>
        )
      })}
    </>
  )
})

function Offer({ offer, onOpen }: { offer: ChatOffer; onOpen: (offer: ChatOffer) => void }) {
  const { t } = useTranslation()
  const Icon = offer.kind === 'skill' ? GraduationCap : Puzzle
  return (
    <div className="mt-2 flex w-full max-w-md items-center gap-3 rounded-card border bg-card px-4 py-3">
      <Icon aria-hidden className="h-5 w-5 shrink-0 text-soft" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold text-ink">{offer.name}</p>
        <p className="text-soft">{t(offer.kind === 'skill' ? 'chat.offeredSkill' : 'chat.offeredPlugin')}</p>
      </div>
      {offer.installed ? (
        <Status tone="ok">{t('skills.installed')}</Status>
      ) : (
        <Button size="sm" onClick={() => onOpen(offer)}>{t('chat.reviewOffer')}</Button>
      )}
    </div>
  )
}

interface OutboxProps {
  messages: OutgoingMessage[]
  /** The run being answered now; later messages wait for it. */
  currentRunId: string | null
  onRetry: (runId: string) => void
  onDiscard: (runId: string) => void
}

/** Messages the user sent that are not part of the record yet. */
export function ChatOutbox({ messages, currentRunId, onRetry, onDiscard }: OutboxProps) {
  const { t } = useTranslation()
  return (
    <>
      {messages.map((message) => {
        const { runId, delivery } = message
        const waiting = delivery === 'sent' && currentRunId !== null && currentRunId !== runId
        return (
          <MessageBubble
            key={runId}
            role="user"
            content={message.text}
            media={attachmentMedia(message)}
            sessionKey={message.sessionKey}
            timestamp={message.createdAt}
            footer={
              delivery === 'failed' ? (
                <div role="alert" className="mt-1.5 text-right text-sm">
                  <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1">
                    <Status tone="bad">{t('chat.notSent')}</Status>
                    <TextButton onClick={() => onRetry(runId)}>{t('common.retry')}</TextButton>
                    <TextButton onClick={() => onDiscard(runId)}>{t('chat.discard')}</TextButton>
                  </div>
                  {message.error && <div className="text-soft">{message.error}</div>}
                </div>
              ) : delivery === 'sending' || waiting ? (
                <div className="mt-1.5 flex items-center gap-1.5 text-xs text-soft">
                  {waiting ? <Clock aria-hidden className="h-3.5 w-3.5" /> : <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />}
                  {waiting && t('chat.waitingTurn')}
                </div>
              ) : null
            }
          />
        )
      })}
    </>
  )
}
