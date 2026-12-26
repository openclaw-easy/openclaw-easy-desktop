import type { DownloadItem, Event, WebContents } from 'electron'
import path from 'path'

const MEDIA_PATH = '/api/chat/media/'

function isChatFile(url: unknown): url is string {
  if (typeof url !== 'string') return false
  try {
    const { protocol, hostname, pathname } = new URL(url)
    if (protocol === 'data:') return true
    return protocol === 'http:' && ['localhost', '127.0.0.1'].includes(hostname) && pathname.startsWith(MEDIA_PATH)
  } catch {
    return false
  }
}

/** Ask where to save a file the assistant made. False when it could not be fetched. */
export function saveChatFile(contents: WebContents, url: unknown, name: unknown): Promise<boolean> {
  if (!isChatFile(url)) return Promise.resolve(false)
  return new Promise((resolve) => {
    const onDownload = (_: Event, item: DownloadItem) => {
      if (item.getURL() !== url) return
      contents.session.off('will-download', onDownload)
      const fileName = typeof name === 'string' ? path.basename(name) : ''
      if (fileName) item.setSaveDialogOptions({ defaultPath: fileName })
      item.once('done', (_done, state) => resolve(state !== 'interrupted'))
    }
    contents.session.on('will-download', onDownload)
    contents.downloadURL(url)
  })
}
