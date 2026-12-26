import React, { useEffect, useState } from 'react'
import { Download, File as FileIcon, FileX, Image as ImageIcon, Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ChatMedia } from '../../gateway/chat-rows'
import { gateway } from '../../gateway/app-gateway'
import { artifactUrl } from '../../gateway/artifact-url'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'

export function InlineImage({ src, name }: { src: string; name: string }) {
  const { t } = useTranslation()
  const [enlarged, setEnlarged] = useState(false)
  const title = name || t('chat.picture')
  return (
    <>
      <button type="button" onClick={() => setEnlarged(true)} className="block max-w-full cursor-zoom-in rounded-ctl">
        <img src={src} alt={title} className="max-h-[300px] max-w-full rounded-ctl object-contain" />
      </button>
      <Dialog open={enlarged} onClose={() => setEnlarged(false)} title={title} width="lg">
        <img src={src} alt="" className="mx-auto max-h-[70vh] max-w-full rounded-ctl object-contain" />
      </Dialog>
    </>
  )
}

function formatSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function FileCard({ media, children }: { media: ChatMedia; children?: React.ReactNode }) {
  const { t } = useTranslation()
  const Icon = media.type === 'missing' ? FileX : media.type === 'image' ? ImageIcon : FileIcon
  const detail = media.type === 'missing' ? t('chat.fileNotDelivered') : media.sizeBytes ? formatSize(media.sizeBytes) : null
  return (
    <div className="flex min-w-[260px] items-center gap-3 rounded-ctl bg-well px-3 py-2">
      <Icon aria-hidden className="h-5 w-5 shrink-0 text-soft" />
      <div className="min-w-0 flex-1 text-sm">
        <div className="truncate font-semibold text-ink" title={media.name}>{media.name || t('chat.file')}</div>
        {detail && <div className="text-soft">{detail}</div>}
      </div>
      {children}
    </div>
  )
}

/** One picture, sound, video or file inside a message. */
export function ChatMediaItem({ media, sessionKey }: { media: ChatMedia; sessionKey: string }) {
  const { t } = useTranslation()
  const { artifactId, type } = media
  const plays = type === 'image' || type === 'audio' || type === 'video'
  const [url, setUrl] = useState(media.dataUrl ?? null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!plays || media.dataUrl || !artifactId) return
    let current = true
    artifactUrl(gateway, sessionKey, artifactId).then(
      (loaded) => current && setUrl(loaded),
      () => current && setFailed(true),
    )
    return () => {
      current = false
    }
  }, [plays, media.dataUrl, artifactId, sessionKey])

  const save = async () => {
    if (!artifactId) return
    try {
      const saved = await window.electronAPI.saveChatFile(await artifactUrl(gateway, sessionKey, artifactId), media.name)
      setFailed(!saved)
    } catch {
      setFailed(true)
    }
  }

  if (failed) return <FileCard media={{ ...media, type: 'missing' }} />
  if (plays && url) {
    if (type === 'image') return <InlineImage src={url} name={media.name} />
    if (type === 'audio') return <audio controls src={url} className="max-w-full" aria-label={media.name || t('chat.file')} />
    return <video controls src={url} className="max-h-[300px] max-w-full rounded-ctl" aria-label={media.name || t('chat.file')} />
  }
  if (plays && artifactId) return <Loader2 role="img" className="h-5 w-5 animate-spin text-soft" aria-label={t('common.loading')} />
  return (
    <FileCard media={media}>
      {artifactId && (
        <Button size="sm" icon={Download} onClick={save}>{t('common.save')}</Button>
      )}
    </FileCard>
  )
}
