import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { recordMessage, toBase64 } from '../lib/recording'

/** Turns speech into text and reads answers aloud. */
export function useTalkMode() {
  const { t, i18n } = useTranslation()
  const [isActive, setIsActive] = useState(false)
  const [phase, setPhase] = useState<'idle' | 'listening' | 'transcribing'>('idle')
  const [isSpeaking, setIsSpeaking] = useState(false)
  /** What the user said, until it is sent or put into the message box. */
  const [heard, setHeard] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const turn = useRef<AbortController | null>(null)

  const listen = useCallback(async () => {
    if (turn.current) return
    const mine = (turn.current = new AbortController())
    setError(null)
    try {
      if (!(await window.electronAPI.isSpeechSetUp())) return setError(t('chat.speech.not-set-up'))
      if (!(await window.electronAPI.requestPermission('microphone'))) return setError(t('chat.microphoneDeniedMac'))
      const sound = await recordMessage(mine.signal, () => setPhase('listening'))
      if (!sound) {
        if (!mine.signal.aborted) setError(t('chat.nothingHeard'))
        return
      }
      setPhase('transcribing')
      const result = await window.electronAPI.transcribeAudio(await toBase64(sound))
      if ('problem' in result) setError([t(`chat.speech.${result.problem}`), result.detail].filter(Boolean).join(' '))
      else if (result.transcript) setHeard(result.transcript)
      else setError(t('chat.nothingHeard'))
    } catch (err) {
      const { name } = err as Error
      console.error('[TalkMode] Recording failed:', name)
      setError(t(name === 'NotAllowedError' ? 'chat.microphoneDenied' : 'chat.recordingFailed'))
    } finally {
      turn.current = null
      setPhase('idle')
    }
  }, [t])

  const stopSpeaking = useCallback(() => {
    window.speechSynthesis.cancel()
    setIsSpeaking(false)
  }, [])

  useEffect(() => {
    if (!isActive) return
    void listen()
    return () => {
      turn.current?.abort('closed')
      stopSpeaking()
    }
  }, [isActive, listen, stopSpeaking])

  const speak = useCallback(
    (text: string) => {
      const words = text
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/[#*_~>]/g, '')
        .replace(/\n{2,}/g, '. ')
        .replace(/\n/g, ' ')
        .trim()
      window.speechSynthesis.cancel()
      // Long texts stop in the middle when they are spoken in one piece.
      const sentences = words.match(/[^.!?。！？]+[.!?。！？]*/g) ?? []
      if (sentences.length === 0) return
      setIsSpeaking(true)
      sentences.forEach((sentence, index) => {
        const utterance = new SpeechSynthesisUtterance(sentence.trim())
        utterance.lang = i18n.language
        if (index === sentences.length - 1) utterance.onend = () => setIsSpeaking(false)
        utterance.onerror = () => setIsSpeaking(false)
        window.speechSynthesis.speak(utterance)
      })
    },
    [i18n.language],
  )

  return {
    isActive,
    setActive: useCallback((active: boolean) => {
      setIsActive(active)
      // The user has seen it. Only a problem that comes later is still news.
      setError(null)
    }, []),
    phase,
    isSpeaking,
    speak,
    heard,
    clearHeard: useCallback(() => setHeard(null), []),
    error,
    clearError: useCallback(() => setError(null), []),
    listen,
    /** The user has finished, however short or quiet it was. */
    finish: useCallback(() => turn.current?.abort('send'), []),
  }
}
