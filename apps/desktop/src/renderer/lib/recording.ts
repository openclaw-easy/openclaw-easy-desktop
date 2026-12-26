import { SpeechTurn } from './speechTurn'

const TYPE = 'audio/webm;codecs=opus'
const CHECK_MS = 100

/**
 * Records until the user stops talking or `stop` is aborted. Resolves with
 * null when nobody spoke, unless the user asked to send it (`abort('send')`).
 */
export async function recordMessage(stop: AbortSignal, onStart: () => void): Promise<Blob | null> {
  const microphone = await navigator.mediaDevices.getUserMedia({ audio: true })
  const context = new AudioContext()
  try {
    if (stop.aborted) return null
    const analyser = context.createAnalyser()
    // At 48 kHz this covers more than the time between two checks.
    analyser.fftSize = 8192
    context.createMediaStreamSource(microphone).connect(analyser)
    const wave = new Float32Array(analyser.fftSize)
    const turn = new SpeechTurn(Date.now())
    const recorder = new MediaRecorder(microphone, { mimeType: TYPE })
    const chunks: Blob[] = []

    await new Promise<void>((resolve, reject) => {
      const end = () => {
        clearInterval(timer)
        if (recorder.state !== 'inactive') recorder.stop()
      }
      const timer = setInterval(() => {
        analyser.getFloatTimeDomainData(wave)
        const loudness = Math.sqrt(wave.reduce((sum, value) => sum + value * value, 0) / wave.length)
        if (turn.next(Date.now(), loudness) === 'done') end()
      }, CHECK_MS)
      recorder.ondataavailable = ({ data }) => chunks.push(data)
      recorder.onstop = () => resolve()
      recorder.onerror = () => {
        end()
        reject(new Error('Recording failed'))
      }
      stop.addEventListener('abort', end, { once: true })
      recorder.start()
      onStart()
    })
    return turn.heard || stop.reason === 'send' ? new Blob(chunks, { type: TYPE }) : null
  } finally {
    microphone.getTracks().forEach((track) => track.stop())
    void context.close()
  }
}

export function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve((reader.result as string).split(',', 2)[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}
