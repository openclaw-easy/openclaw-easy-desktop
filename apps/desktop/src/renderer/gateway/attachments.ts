import type { ChatAttachment } from './chat-session'

export interface AttachmentLimits {
  maxBytes: number
  maxImageBytes: number
  /** Size of one whole request, with files counted as base64. */
  maxPayload: number
}

export const ACCEPTED_FILES = 'image/png,image/jpeg,image/gif,image/webp,application/pdf,.txt,.md,.csv'

const MB = 1024 * 1024
const FALLBACK: AttachmentLimits = { maxBytes: 20 * MB, maxImageBytes: 6 * MB, maxPayload: 25 * MB }
const ROOM_FOR_TEXT = 64 * 1024
const PHOTO_SIDES = [2048, 1536, 1024]

export function attachmentLimits(
  policy: { maxPayload: number; attachments?: { maxBytes: number; maxImageBytes: number } } | undefined,
): AttachmentLimits {
  return policy ? { ...FALLBACK, ...policy.attachments, maxPayload: policy.maxPayload } : FALLBACK
}

export function fitsInOneMessage(attachments: ChatAttachment[], limits: AttachmentLimits): boolean {
  return attachments.reduce((total, { content }) => total + content.length, ROOM_FOR_TEXT) <= limits.maxPayload
}

export function scaledSize(width: number, height: number, maxSide: number): { width: number; height: number } {
  const factor = Math.min(1, maxSide / Math.max(width, height))
  return { width: Math.round(width * factor), height: Math.round(height * factor) }
}

async function shrinkPhoto(file: File, maxSide: number): Promise<Blob> {
  const picture = await createImageBitmap(file)
  const { width, height } = scaledSize(picture.width, picture.height, maxSide)
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d')!
  context.fillStyle = '#fff'
  context.fillRect(0, 0, width, height)
  context.drawImage(picture, 0, 0, width, height)
  picture.close()
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

/** Null when the file is larger than the Gateway accepts. Photos are made smaller first. */
export async function readAttachment(
  file: File,
  limits: AttachmentLimits,
  shrink: (file: File, maxSide: number) => Promise<Blob> = shrinkPhoto,
): Promise<ChatAttachment | null> {
  const mimeType = file.type || 'text/plain'
  if (!mimeType.startsWith('image/')) {
    return file.size > limits.maxBytes ? null : { fileName: file.name, mimeType, content: await toBase64(file) }
  }
  if (file.size <= limits.maxImageBytes) return { fileName: file.name, mimeType, content: await toBase64(file) }
  for (const side of PHOTO_SIDES) {
    const smaller = await shrink(file, side)
    if (smaller.size <= limits.maxImageBytes) {
      return { fileName: file.name.replace(/\.[^.]+$/, '') + '.jpg', mimeType: smaller.type, content: await toBase64(smaller) }
    }
  }
  return null
}
