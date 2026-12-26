import { describe, expect, it } from 'vitest'
import { fitsInOneMessage, readAttachment, scaledSize } from './attachments'

const limits = { maxBytes: 100, maxImageBytes: 50, maxPayload: 2000 }

describe('attachments', () => {
  it('reads a file as base64 with its name and type', async () => {
    const file = new File([Buffer.from('hello')], 'note.txt', { type: 'text/plain' })
    expect(await readAttachment(file, limits)).toEqual({ fileName: 'note.txt', mimeType: 'text/plain', content: 'aGVsbG8=' })
  })

  it('refuses a document over the limit of the Gateway', async () => {
    const file = new File([Buffer.alloc(101)], 'big.pdf', { type: 'application/pdf' })
    expect(await readAttachment(file, limits)).toBeNull()
  })

  it('shrinks a photo that is too large instead of refusing it', async () => {
    const photo = new File([Buffer.alloc(80)], 'holiday.png', { type: 'image/png' })
    const sides: number[] = []
    const shrink = async (_: File, side: number) => {
      sides.push(side)
      return new Blob([Buffer.alloc(sides.length === 1 ? 60 : 30)], { type: 'image/jpeg' })
    }
    const attachment = await readAttachment(photo, limits, shrink)
    expect(attachment).toMatchObject({ fileName: 'holiday.jpg', mimeType: 'image/jpeg' })
    expect(Buffer.from(attachment!.content, 'base64')).toHaveLength(30)
    expect(sides[1]).toBeLessThan(sides[0])
  })

  it('keeps the shape of a photo and never enlarges it', () => {
    expect(scaledSize(4000, 3000, 2000)).toEqual({ width: 2000, height: 1500 })
    expect(scaledSize(800, 600, 2000)).toEqual({ width: 800, height: 600 })
  })

  it('adds up all files of one message', () => {
    const file = { fileName: 'a', mimeType: 'text/plain', content: 'x'.repeat(900) }
    expect(fitsInOneMessage([file], { ...limits, maxPayload: 70_000 })).toBe(true)
    expect(fitsInOneMessage([file, { ...file, content: 'x'.repeat(5000) }], { ...limits, maxPayload: 70_000 })).toBe(false)
  })
})
