import React, { useEffect, useRef, useState } from 'react'
import { ArrowUp, File as FileIcon, Mic, Paperclip, Square, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { CHAT_MESSAGE_COUNTER_THRESHOLD, MAX_CHAT_MESSAGE_LENGTH } from '../../../shared/constants'
import { ACCEPTED_FILES, fitsInOneMessage, readAttachment, type AttachmentLimits } from '../../gateway/attachments'
import type { ChatAttachment, ChatDraft } from '../../gateway/chat-session'
import { cn } from '../../lib/utils'
import { Button, IconButton } from '../ui/button'
import { sendsMessage } from './enterKey'

interface ChatComposerProps {
  ready: boolean
  /** Shown in the empty box: what to do, or why nothing can be sent yet. */
  placeholder: string
  running: boolean
  stopping: boolean
  limits: AttachmentLimits
  /** Text from another page to add to the draft. */
  suggested: string | null
  onSuggested: () => void
  /** Words from the microphone to add to the draft. */
  dictated: string | null
  onDictated: () => void
  talkMode: { active: boolean; toggle: () => void }
  /** Returns false when the draft should stay in the box. */
  onSend: (draft: ChatDraft) => boolean
  onStop: () => void
  onProblem: (text: string) => void
}

export function ChatComposer(props: ChatComposerProps) {
  const { ready, placeholder, running, stopping, limits, suggested, onSuggested, dictated, onDictated, talkMode, onSend, onStop, onProblem } = props
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [files, setFiles] = useState<ChatAttachment[]>([])
  const textarea = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!dictated) return
    setText((before) => (before ? `${before} ${dictated}` : dictated))
    onDictated()
  }, [dictated, onDictated])

  useEffect(() => {
    if (!suggested) return
    setText((before) => (before.trim() ? `${before}\n${suggested}` : suggested))
    onSuggested()
    textarea.current?.focus()
  }, [suggested, onSuggested])

  const addFiles = async (chosen: File[]) => {
    const added: ChatAttachment[] = []
    for (const file of chosen) {
      try {
        const attachment = await readAttachment(file, limits)
        if (attachment) added.push(attachment)
        else onProblem(t('chat.fileTooLarge', { name: file.name }))
      } catch {
        onProblem(t('chat.fileUnreadable', { name: file.name }))
      }
    }
    setFiles((before) => [...before, ...added])
  }

  const empty = !text.trim() && files.length === 0
  const send = () => {
    if (empty || !ready) return
    // `maxLength` stops typing, but not every way of filling the box.
    if (text.length > MAX_CHAT_MESSAGE_LENGTH) return onProblem(t('chat.messageTooLong', { max: MAX_CHAT_MESSAGE_LENGTH }))
    if (!fitsInOneMessage(files, limits)) return onProblem(t('chat.filesTooLargeTogether'))
    if (!onSend({ text: text.trim(), attachments: files })) return
    setText('')
    setFiles([])
  }

  const remaining = MAX_CHAT_MESSAGE_LENGTH - text.length

  return (
    <div
      className="rounded-panel border border-edge bg-card transition-colors focus-within:border-sea focus-within:shadow-[0_0_0_1px_rgb(var(--sea))]"
      onClick={(event) => {
        if (event.target === event.currentTarget) textarea.current?.focus()
      }}
    >
      {files.length > 0 && (
        <div className="flex flex-wrap gap-2.5 px-4 pt-4">
          {files.map((file, index) => (
            <div key={index} className="relative rounded-ctl border bg-well text-sm">
              {file.mimeType.startsWith('image/') ? (
                <img src={`data:${file.mimeType};base64,${file.content}`} alt={file.fileName} className="h-16 rounded-ctl object-cover" />
              ) : (
                <span className="flex h-16 max-w-[220px] items-center gap-2 px-3">
                  <FileIcon aria-hidden className="h-4 w-4 shrink-0 text-soft" />
                  <span className="truncate" title={file.fileName}>{file.fileName}</span>
                </span>
              )}
              <button
                type="button"
                onClick={() => setFiles((before) => before.filter((_, other) => other !== index))}
                aria-label={t('chat.removeFile', { name: file.fileName })}
                className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full border border-edge bg-card text-ink hover:bg-well"
              >
                <X aria-hidden className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      <input
        ref={picker}
        type="file"
        multiple
        accept={ACCEPTED_FILES}
        className="hidden"
        onChange={(e) => {
          void addFiles([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />

      <textarea
        ref={textarea}
        rows={1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (!sendsMessage(e)) return
          e.preventDefault()
          send()
        }}
        onPaste={(e) => {
          const pasted = [...e.clipboardData.files]
          if (pasted.length === 0) return
          e.preventDefault()
          void addFiles(pasted)
        }}
        placeholder={placeholder}
        aria-label={t('chat.placeholder')}
        maxLength={MAX_CHAT_MESSAGE_LENGTH}
        className="block max-h-[200px] w-full resize-none [field-sizing:content] bg-transparent px-4 pb-1 pt-3.5 text-base text-ink focus-visible:outline-none"
      />

      <div className="flex items-center gap-1 p-2 pl-2.5">
        <IconButton icon={Paperclip} label={t('chat.attachFile')} disabled={!ready} onClick={() => picker.current?.click()} />
        <IconButton
          icon={Mic}
          label={t(talkMode.active ? 'chat.disableTalkMode' : 'chat.enableTalkMode')}
          aria-pressed={talkMode.active}
          disabled={!ready && !talkMode.active}
          onClick={talkMode.toggle}
          className={cn(talkMode.active && 'bg-sea/15 text-sea')}
        />
        <span className="flex-1" />
        {remaining <= CHAT_MESSAGE_COUNTER_THRESHOLD ? (
          <span
            aria-live="polite"
            aria-label={t('chat.charactersRemaining', { remaining })}
            className={cn('px-3 text-xs tabular-nums', remaining <= 0 ? 'text-bad' : 'text-soft')}
          >
            {text.length} / {MAX_CHAT_MESSAGE_LENGTH}
          </span>
        ) : (
          ready && <span className="px-3 text-xs text-soft">{t('chat.sendShortcut')}</span>
        )}
        {running && (
          <Button icon={Square} busy={stopping} disabled={!ready} onClick={onStop}>
            {t(stopping ? 'common.stopping' : 'chat.stop')}
          </Button>
        )}
        {(!running || !empty) && (
          <Button variant="primary" icon={ArrowUp} disabled={empty || !ready} onClick={send}>
            {t('chat.send')}
          </Button>
        )}
      </div>
    </div>
  )
}
