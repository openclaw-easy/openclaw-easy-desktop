import { EventEmitter } from 'events'
import { describe, expect, it, vi } from 'vitest'
import { saveChatFile } from './save-chat-file'

function fakeWindow(outcome: 'completed' | 'cancelled' | 'interrupted') {
  const session = new EventEmitter()
  const item = Object.assign(new EventEmitter(), { setSaveDialogOptions: vi.fn(), getURL: (): string => '' })
  const downloadURL = vi.fn((url: string) => {
    item.getURL = () => url
    session.emit('will-download', {}, item)
    item.emit('done', {}, outcome)
  })
  return { contents: { session, downloadURL } as any, item, downloadURL, session }
}

const FILE = 'http://localhost:18789/api/chat/media/outgoing/a/report.pdf?mediaTicket=t'

describe('saving a file from the chat', () => {
  it('asks where to save it under its own name', async () => {
    const { contents, item, session } = fakeWindow('completed')
    expect(await saveChatFile(contents, FILE, 'report.pdf')).toBe(true)
    expect(item.setSaveDialogOptions).toHaveBeenCalledWith({ defaultPath: 'report.pdf' })
    expect(session.listenerCount('will-download')).toBe(0)
  })

  it('strips folders from the suggested name', async () => {
    const { contents, item } = fakeWindow('completed')
    await saveChatFile(contents, FILE, '../../.zshrc/evil.sh')
    expect(item.setSaveDialogOptions).toHaveBeenCalledWith({ defaultPath: 'evil.sh' })
  })

  it('treats a closed dialog as fine and a broken download as a failure', async () => {
    expect(await saveChatFile(fakeWindow('cancelled').contents, FILE, 'a')).toBe(true)
    expect(await saveChatFile(fakeWindow('interrupted').contents, FILE, 'a')).toBe(false)
  })

  it.each(['https://example.com/x', 'file:///etc/passwd', 'http://localhost:18789/other', 'javascript:1', 42])(
    'refuses %s',
    async (url) => {
      const { contents, downloadURL } = fakeWindow('completed')
      expect(await saveChatFile(contents, url, 'x')).toBe(false)
      expect(downloadURL).not.toHaveBeenCalled()
    },
  )

  it('accepts a small file that arrived inside the message', async () => {
    const { contents } = fakeWindow('completed')
    expect(await saveChatFile(contents, 'data:text/plain;base64,aGk=', 'hi.txt')).toBe(true)
  })
})
