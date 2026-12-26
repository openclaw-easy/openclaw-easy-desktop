import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MessagesSquare, Play, Plus, Sparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useStore } from 'zustand'
import { hasChosenAI, mainModel } from '../../../../shared/appConfig'
import { chat, gateway } from '../../../gateway/app-gateway'
import { attachmentLimits } from '../../../gateway/attachments'
import { FAILURE_TEXTS } from '../../../gateway/answer-failure'
import type { ChatOffer } from '../../../gateway/chat-rows'
import type { ChatDraft, ChatProblem } from '../../../gateway/chat-session'
import { liveReplyText } from '../../../gateway/message-text'
import { toolLabel } from '../../../gateway/tool-label'
import { useAppConfig } from '../../../hooks/useAppConfig'
import { useTalkMode } from '../../../hooks/useTalkMode'
import { chatAppName } from '../../../lib/chatAppName'
import { modelChoices, modelName, offeredRef } from '../../../lib/modelChoices'
import { ChatComposer } from '../../chat/ChatComposer'
import { ChatNotice } from '../../chat/ChatNotice'
import { ChatOutbox, ChatRows } from '../../chat/ChatRows'
import { StreamingIndicator } from '../../chat/StreamingIndicator'
import { TalkModeOverlay } from '../../chat/TalkModeOverlay'
import { Button, TextButton } from '../../ui/button'
import { Notice } from '../../ui/notice'
import { Page } from '../../ui/page'
import { Empty, Loading } from '../../ui/states'
import type { StartupMessage } from '../startupMessage'
import { ModelSelect } from '../ModelSelect'
import { conversationTitle } from './SessionsSection'

interface ChatSectionProps {
  assistant: 'on' | 'starting' | 'off'
  /** Why a start takes long or did not work. */
  startup: StartupMessage | null
  onStart: () => void
  onOpenDoctor: () => void
  isActive: boolean
  /** Text another page wants the user to send. */
  suggested: string | null
  onSuggested: () => void
  onNewChat: () => void
  onShowConversations: () => void
  onGoToVoiceSettings: () => void
  onChooseAI: () => void
  onOpenOffer: (offer: ChatOffer) => void
}

const SLOW_REPLY_MS = 25_000
const NEAR_BOTTOM_PX = 80

/** The reply being written. On its own so that the messages above it do not render again for every word. */
function LiveReply({ onGrow }: { onGrow: () => void }) {
  const { t } = useTranslation()
  const run = useStore(chat.state, (state) => state.run)
  const [slow, setSlow] = useState(false)
  const text = useMemo(() => liveReplyText(run?.text ?? ''), [run?.text])
  const silent = run !== null && !text && !run.tool

  useEffect(() => {
    setSlow(false)
    if (!silent) return
    const timer = setTimeout(() => setSlow(true), SLOW_REPLY_MS)
    return () => clearTimeout(timer)
  }, [silent, run?.runId])
  useEffect(onGrow, [text, run?.tool, onGrow])

  if (!run) return null
  const activity = run.stopping
    ? t('common.stopping')
    : run.offline
      ? t('chat.waitingForNetwork')
      : run.tool
        ? t('chat.usingTool', { tool: toolLabel(run.tool, t) })
        : text
          ? ''
          : t(slow ? 'chat.responseDelayed' : 'chat.thinking')
  return <StreamingIndicator text={text} activity={activity} />
}

export const ChatSection = memo(function ChatSection(props: ChatSectionProps) {
  const { assistant, startup, onStart, onOpenDoctor, isActive, suggested, onSuggested, onNewChat, onShowConversations, onGoToVoiceSettings, onChooseAI, onOpenOffer } = props
  const { t } = useTranslation()
  const status = useStore(gateway.state, (state) => state.status)
  const policy = useStore(gateway.state, (state) => state.hello?.policy)
  const { sessionKey, conversation, rows, outbox, problem, loaded, hasOlder } = useStore(chat.state)
  const running = useStore(chat.state, (state) => state.run !== null)
  const stopping = useStore(chat.state, (state) => state.run?.stopping === true)
  const runId = useStore(chat.state, (state) => state.run?.runId ?? null)
  const ready = status === 'ready'
  const limits = useMemo(() => attachmentLimits(policy), [policy])
  const messages = outbox.filter((message) => message.sessionKey === sessionKey)

  const { config, localModels, reload } = useAppConfig()
  const [openclaw, setOpenclaw] = useState<unknown>(null)
  const usualModel = mainModel(openclaw)
  const needsAI = config !== null && openclaw !== null && !hasChosenAI(config, openclaw)
  const [notice, setNotice] = useState<string | null>(null)
  const choices = useMemo(() => modelChoices({ config, localModels }), [config, localModels])

  useEffect(() => {
    if (!isActive) return
    void reload()
    void window.electronAPI.getOpenClawConfig().then((result) => setOpenclaw(result.config ?? null))
  }, [isActive, reload])

  const talkMode = useTalkMode()
  const list = useRef<HTMLDivElement>(null)
  const stick = useRef(true)

  const send = useCallback((draft: ChatDraft): boolean => {
    setNotice(null)
    stick.current = true
    void chat.send(draft)
    return true
  }, [])

  const toBottom = useCallback(() => {
    if (stick.current && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [])
  useEffect(() => {
    stick.current = true
  }, [sessionKey])
  useEffect(toBottom, [rows, messages.length, running, isActive, problem, notice, status, assistant, talkMode.isActive, toBottom])

  const showOlder = async () => {
    const box = list.current
    if (!box) return
    const fromEnd = box.scrollHeight - box.scrollTop
    await chat.showOlder()
    requestAnimationFrame(() => {
      box.scrollTop = box.scrollHeight - fromEnd
    })
  }

  const spoken = useRef<string | null>(null)
  const last = rows[rows.length - 1]

  useEffect(() => {
    if (!isActive && talkMode.isActive) talkMode.setActive(false)
  }, [isActive])

  useEffect(() => {
    if (!talkMode.isActive || running || last?.kind !== 'message' || last.role !== 'assistant' || last.id === spoken.current) return
    spoken.current = last.id
    talkMode.speak(last.text)
  }, [last, running])

  // Talk mode sends what was heard, then listens again once the answer has been spoken.
  useEffect(() => {
    if (!talkMode.isActive || !talkMode.heard || running || !ready) return
    talkMode.clearHeard()
    send({ text: talkMode.heard })
  }, [talkMode.heard, talkMode.isActive, running, ready])
  // After a problem it waits for the user. Listening again would hide the problem and could cost money.
  const mayListen = talkMode.isActive && talkMode.phase === 'idle' && !talkMode.isSpeaking && !talkMode.error && !running && ready
  useEffect(() => {
    if (!mayListen) return
    const timer = setTimeout(talkMode.listen, 500)
    return () => clearTimeout(timer)
  }, [mayListen, talkMode.listen])
  useEffect(() => {
    if (talkMode.isActive || !talkMode.error) return
    setNotice(talkMode.error)
    talkMode.clearError()
  }, [talkMode.isActive, talkMode.error])

  const describe = ({ kind, text }: ChatProblem): string => {
    if (kind === 'stop-failed') return t('chat.stopFailed')
    if (kind === 'load-failed') return t('chat.loadFailed')
    if (kind === 'model-refused') return [t('chat.modelRefused'), text].join(' ')
    const message = t(FAILURE_TEXTS[kind])
    return kind === 'run-failed' && text ? `${message} ${text}` : message
  }
  const trouble = problem && describe(problem)
  const canAskAgain = chat.unanswered() !== null
  const askAgain = useCallback(() => {
    const question = chat.unanswered()
    if (question) send(question)
  }, [send])

  const off = !ready && assistant === 'off'
  const lost = !ready && assistant === 'on' && status === 'offline'
  const startingText = t(status === 'restarting' ? 'chat.assistantRestarting' : 'chat.assistantStarting')
  const hasMessages = rows.length > 0 || messages.length > 0 || running
  const failed = startup?.tone === 'error' ? startup : null
  const offText = t(failed?.key ?? 'home.offText')
  const startButton = (
    <Button variant="primary" icon={Play} onClick={onStart}>{t(failed?.action === 'retry' ? 'common.tryAgain' : 'home.start')}</Button>
  )
  const startActions =
    failed?.action === 'doctor' ? <Button variant="primary" onClick={onOpenDoctor}>{t('startup.openDoctor')}</Button> : startButton
  // One request at a time, in the order of the start page: without an AI, starting does not help yet.
  const wantsAI = needsAI && assistant !== 'starting' && !lost

  return (
    <Page
      bare
      title={conversation && !conversation.isMain ? conversationTitle(conversation, t) : t('nav.chat')}
      actions={
        <>
          {ready && conversation && !conversation.readOnly && choices.length > 0 && (
            <ModelSelect
              className="max-w-[280px] [&>select]:[field-sizing:content]"
              label={t('chat.modelForThisChat')}
              value={conversation.hasOwnModel && conversation.model ? offeredRef(choices, conversation.model) : ''}
              none={usualModel ? t('chat.usualModel', { model: modelName(usualModel) }) : t('chat.usual')}
              choices={choices}
              onChange={(ref) => void chat.setModel(ref || null)}
            />
          )}
          <Button variant="quiet" icon={MessagesSquare} onClick={onShowConversations}>{t('sessions.allConversations')}</Button>
          <Button icon={Plus} disabled={!ready} onClick={onNewChat}>{t('sessions.newChat')}</Button>
        </>
      }
    >
      <div className="flex h-full flex-col">
        <div
          ref={list}
          onScroll={({ currentTarget: box }) => {
            stick.current = box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_BOTTOM_PX
          }}
          className="gutter min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-8"
        >
          <div className="mx-auto min-h-full max-w-[760px] space-y-3 pb-4 pt-6">
            {hasMessages ? (
              <>
                {hasOlder && <p className="text-center text-sm"><TextButton onClick={showOlder}>{t('chat.showOlder')}</TextButton></p>}
                <ChatRows rows={rows} sessionKey={sessionKey} onOpenOffer={onOpenOffer} onAskAgain={canAskAgain ? askAgain : undefined} />
                <ChatOutbox
                  messages={messages}
                  currentRunId={runId}
                  onRetry={(id) => void chat.retry(id)}
                  onDiscard={(id) => chat.discard(id)}
                />
                <LiveReply onGrow={toBottom} />
              </>
            ) : wantsAI ? (
              <Empty
                title={t('nextStep.ai.title')}
                text={t('nextStep.ai.text')}
                action={<Button variant="primary" icon={Sparkles} onClick={onChooseAI}>{t('nextStep.ai.button')}</Button>}
              />
            ) : off ? (
              <Empty title={t('home.offTitle')} text={offText} action={startActions} />
            ) : lost ? null : !ready || !loaded ? (
              <Loading>{ready ? t('chat.loadingHistory') : startup?.tone === 'progress' ? t(startup.key) : startingText}</Loading>
            ) : (
              <Empty title={t('chat.startConversation')} text={t('chat.typeBelow')} />
            )}
          </div>
        </div>

        <div className="gutter shrink-0 overflow-hidden px-8 pb-5 pt-2">
          <div className="mx-auto max-w-[760px] space-y-3">
            {off && hasMessages && !wantsAI && (
              <Notice tone={failed ? 'bad' : 'info'} inline actions={startActions}>
                {offText}
              </Notice>
            )}
            {lost && (
              <ChatNotice action={{ label: t('common.reconnect'), onClick: () => gateway.reconnect() }}>{t('chat.connectionLost')}</ChatNotice>
            )}
            {wantsAI && hasMessages && (
              <ChatNotice tone="info" action={{ label: t('aiChoice.choose'), onClick: onChooseAI }}>
                {t('nextStep.ai.text')}
              </ChatNotice>
            )}
            {trouble && (
              <ChatNotice
                tone="bad"
                action={canAskAgain ? { label: t('common.retry'), onClick: askAgain } : undefined}
                onDismiss={() => chat.dismissProblem()}
              >
                {trouble}
              </ChatNotice>
            )}
            {notice && <ChatNotice onDismiss={() => setNotice(null)}>{notice}</ChatNotice>}

            {talkMode.isActive && (
              <TalkModeOverlay
                status={talkMode.phase !== 'idle' ? talkMode.phase : talkMode.isSpeaking ? 'speaking' : running ? 'thinking' : 'idle'}
                error={talkMode.error}
                onToggleListening={() => (talkMode.phase === 'listening' ? talkMode.finish() : void talkMode.listen())}
                onClose={() => talkMode.setActive(false)}
                onGoToVoiceSettings={onGoToVoiceSettings}
              />
            )}

            {conversation?.readOnly ? (
              <p className="rounded-panel bg-well px-5 py-4 text-center text-sm text-soft">
                {conversation.channel ? t('sessions.happensIn', { channel: chatAppName(t, conversation.channel) }) : t('sessions.readOnly')}
              </p>
            ) : (
              <ChatComposer
                ready={ready}
                placeholder={ready ? t('chat.placeholder') : wantsAI ? t('chat.needsAI') : off ? t('chat.assistantOff') : lost ? t('chat.connectionLost') : startingText}
                running={running}
                stopping={stopping}
                limits={limits}
                suggested={suggested}
                onSuggested={onSuggested}
                dictated={talkMode.isActive ? null : talkMode.heard}
                onDictated={talkMode.clearHeard}
                talkMode={{
                  active: talkMode.isActive,
                  toggle: () => {
                    spoken.current = last?.id ?? null
                    talkMode.setActive(!talkMode.isActive)
                  },
                }}
                onSend={send}
                onStop={() => void chat.stop()}
                onProblem={setNotice}
              />
            )}
          </div>
        </div>
      </div>
    </Page>
  )
})
