import { useCallback, useEffect, useState } from 'react'
import { Download, Mic, Play, Square } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useToast } from '../../../contexts/ToastContext'
import { sentences } from '../../../lib/sentences'
import { Button } from '../../ui/button'
import { Segmented } from '../../ui/choice'
import { Disclosure, More } from '../../ui/disclosure'
import { Field, Input, SecretInput, Select } from '../../ui/field'
import { Notice, Status } from '../../ui/notice'
import { Loading } from '../../ui/states'

const WHISPER_MODELS = [
  { id: 'tiny', nameKey: 'aiProvider.tinyModel' },
  { id: 'base', nameKey: 'aiProvider.baseModel' },
  { id: 'small', nameKey: 'aiProvider.smallModel' },
  { id: 'medium', nameKey: 'aiProvider.mediumModel' },
  { id: 'large-v3', nameKey: 'aiProvider.largeModel' },
  { id: 'turbo', nameKey: 'aiProvider.turboModel' },
]

// The local server cannot be installed on Windows.
const canRunLocally = window.electronAPI.getPlatform() !== 'win32'

type WhisperServerStatus = 'stopped' | 'installing' | 'starting' | 'running' | 'error'

/** How the app turns speech into text. It has nothing to do with the model that answers. */
export function VoiceSettings() {
  const { t, i18n } = useTranslation()
  const { addToast } = useToast()
  const [aiKeys, setAiKeys] = useState<{ openai?: string; google?: string }>({})
  const [sttProvider, setSttProvider] = useState<'local' | 'openai' | 'google'>('openai')
  const [sttOpenaiKey, setSttOpenaiKey] = useState('')
  const [sttGoogleKey, setSttGoogleKey] = useState('')
  const [sttLocalEndpoint, setSttLocalEndpoint] = useState('http://localhost:8000')
  const [sttLocalModel, setSttLocalModel] = useState('')
  const [sttSaving, setSttSaving] = useState(false)

  const [whisperStatus, setWhisperStatus] = useState<WhisperServerStatus>('stopped')
  const [whisperInstalled, setWhisperInstalled] = useState<boolean | null>(null)
  const [whisperCanInstall, setWhisperCanInstall] = useState(false)
  const [whisperInstallerTool, setWhisperInstallerTool] = useState<string | null>(null)
  const [whisperModel, setWhisperModel] = useState('small')
  const [whisperPort, setWhisperPort] = useState(8000)
  const [whisperError, setWhisperError] = useState<string | undefined>()
  const [showVoiceSection, setShowVoiceSection] = useState(false)
  const [whisperInstalling, setWhisperInstalling] = useState(false)

  const detectWhisper = useCallback(async () => {
    try {
      const result = await window.electronAPI?.detectWhisperServer?.()
      if (result) {
        setWhisperInstalled(result.installed)
        setWhisperCanInstall(result.canInstall)
        setWhisperInstallerTool(result.installerTool)
      } else {
        // API unavailable — fall through to not-installed state
        setWhisperInstalled(false)
      }
      const status = await window.electronAPI?.getWhisperServerStatus?.()
      if (status) {
        setWhisperStatus(status.status)
        setWhisperPort(status.port)
        setWhisperModel(status.model)
        setWhisperError(status.error)
      }
    } catch (err) {
      console.error('Failed to detect whisper server:', err)
      setWhisperInstalled(false)
    }
  }, [])

  useEffect(() => {
    if (sttProvider === 'local') {
      // Reset to loading state, then detect
      setWhisperInstalled(null)
      detectWhisper()
    }
  }, [sttProvider, detectWhisper])

  useEffect(() => {
    const cleanup = window.electronAPI?.onWhisperServerStatus?.((status) => {
      setWhisperStatus(status.status)
      setWhisperPort(status.port)
      setWhisperModel(status.model)
      setWhisperInstalled(status.installed)
      setWhisperError(status.error)
      if (status.status === 'running' || status.status === 'stopped') {
        setWhisperInstalling(false)
      }
    })
    return () => cleanup?.()
  }, [])

  const handleWhisperInstall = async () => {
    setWhisperInstalling(true)
    try {
      const result = await window.electronAPI?.installWhisperServer?.()
      if (result?.success) {
        setWhisperInstalled(true)
        addToast(t('aiProvider.whisperInstalled'), 'success')
      } else {
        addToast(result?.error || t('aiProvider.installFailed'), 'error')
      }
    } catch {
      addToast(t('aiProvider.installFailed'), 'error')
    } finally {
      setWhisperInstalling(false)
    }
  }

  const handleWhisperStart = async () => {
    try {
      const result = await window.electronAPI?.startWhisperServer?.(whisperModel, whisperPort)
      if (!result?.success) {
        addToast(result?.error || t('aiProvider.startFailed'), 'error')
      }
    } catch {
      addToast(t('aiProvider.startFailed'), 'error')
    }
  }

  const handleWhisperStop = async () => {
    try {
      await window.electronAPI?.stopWhisperServer?.()
    } catch {
      addToast(t('aiProvider.stopFailed'), 'error')
    }
  }

  const handleWhisperModelChange = async (newModel: string) => {
    setWhisperModel(newModel)
    // If server is running, restart with new model
    if (whisperStatus === 'running') {
      await window.electronAPI?.stopWhisperServer?.()
      await window.electronAPI?.startWhisperServer?.(newModel, whisperPort)
    }
  }

  // The first time, the keys the user already gave for the assistant are filled in.
  useEffect(() => {
    void window.electronAPI.getConfig().then((config) => {
      const { stt, byok } = config ?? {}
      setAiKeys({ openai: byok?.apiKeys?.openai, google: byok?.apiKeys?.google })
      setSttOpenaiKey(stt?.openaiApiKey || byok?.apiKeys?.openai || '')
      setSttGoogleKey(stt?.googleApiKey || byok?.apiKeys?.google || '')
      if (!stt) return
      // `ollama` is the old name of `local`.
      setSttProvider((stt.provider as string) === 'ollama' ? 'local' : stt.provider || 'openai')
      setSttLocalEndpoint(stt.localEndpoint || 'http://localhost:8000')
      setSttLocalModel(stt.localModel || '')
    })
  }, [])

  const handleSaveStt = async () => {
    setSttSaving(true)
    try {
      const appConfig = await window.electronAPI.getConfig() || {}
      const updated = {
        ...appConfig,
        stt: {
          provider: sttProvider,
          openaiApiKey: sttOpenaiKey,
          googleApiKey: sttGoogleKey,
          localEndpoint: sttLocalEndpoint,
          localModel: sttLocalModel,
        },
      }
      await window.electronAPI.saveConfig(updated)
      addToast(t('aiProvider.voiceSettingsSaved'), 'success')
    } catch (error) {
      console.error('Failed to save STT config:', error)
      addToast(t('aiProvider.voiceSettingsFailed'), 'error')
    } finally {
      setSttSaving(false)
    }
  }

  const services = [
    { value: 'openai' as const, label: 'OpenAI' },
    { value: 'local' as const, label: t('aiChoice.local') },
    { value: 'google' as const, label: 'Google Cloud' },
  ].filter(({ value }) => value !== 'local' || canRunLocally || sttProvider === 'local')
  const cloud = {
    openai: { name: 'OpenAI', key: sttOpenaiKey, setKey: setSttOpenaiKey, sameAs: aiKeys.openai, example: 'sk-...' },
    google: { name: 'Google', key: sttGoogleKey, setKey: setSttGoogleKey, sameAs: aiKeys.google, example: 'AIza...' },
  }
  const service = sttProvider === 'local' ? null : cloud[sttProvider]

  return (
    <Disclosure
      icon={Mic}
      title={t('aiProvider.voiceStt')}
      text={t('aiProvider.voiceDesc')}
      open={showVoiceSection}
      onToggle={() => setShowVoiceSection(!showVoiceSection)}
    >
      <Segmented label={t('aiProvider.sttProvider')} value={sttProvider} options={services} onChange={setSttProvider} />

      {service && (
        <Field
          className="max-w-md"
          label={t('aiProvider.speechKey', { provider: service.name })}
          hint={sentences(
            i18n.language,
            t('aiProvider.speechKeyHint', { provider: service.name }),
            service.key && service.key === service.sameAs && t('aiProvider.prefilledFromByok', { provider: service.name }),
          )}
        >
          <SecretInput key={service.name} value={service.key} onChange={(e) => service.setKey(e.target.value)} placeholder={service.example} />
        </Field>
      )}

      {sttProvider === 'local' &&
        (whisperInstalled === null ? (
          <Loading className="py-2">{t('aiProvider.detectingWhisper')}</Loading>
        ) : !whisperInstalled ? (
          <Notice
            tone="info"
            role="none"
            title={t('aiProvider.whisperNotInstalled')}
            actions={
              whisperCanInstall && (
                <Button size="sm" icon={Download} busy={whisperInstalling} onClick={handleWhisperInstall}>
                  {t(whisperInstalling ? 'common.installing' : 'aiProvider.installWhisperServer')}
                </Button>
              )
            }
          >
            {whisperCanInstall ? (
              t('aiProvider.installViaHint', { tool: whisperInstallerTool })
            ) : (
              <>
                {t('aiProvider.installManualHint')} <code className="select-text font-mono">pipx install faster-whisper-server</code>
              </>
            )}
          </Notice>
        ) : (
          <>
            <div className="flex max-w-md items-center justify-between gap-4 rounded-ctl bg-well px-4 py-3">
              <span role="status">
                <Status
                  tone={whisperStatus === 'running' ? 'ok' : whisperStatus === 'error' ? 'bad' : whisperStatus === 'stopped' ? 'off' : 'warn'}
                  busy={whisperStatus === 'starting' || whisperStatus === 'installing'}
                >
                  {whisperStatus === 'running' && t('aiProvider.runningOnPort', { port: whisperPort })}
                  {whisperStatus === 'starting' && t('aiProvider.startingDownloading')}
                  {whisperStatus === 'stopped' && t('aiProvider.stopped')}
                  {whisperStatus === 'installing' && t('common.installing')}
                  {whisperStatus === 'error' && (whisperError || t('common.error'))}
                </Status>
              </span>
              {whisperStatus === 'running' ? (
                <Button size="sm" icon={Square} onClick={handleWhisperStop}>{t('aiProvider.stop')}</Button>
              ) : (
                whisperStatus !== 'starting' && (
                  <Button size="sm" icon={Play} disabled={whisperStatus === 'installing'} onClick={handleWhisperStart}>{t('aiProvider.start')}</Button>
                )
              )}
            </div>
            <Field className="max-w-md" label={t('aiProvider.model')}>
              <Select value={whisperModel} onChange={(e) => handleWhisperModelChange(e.target.value)}>
                {WHISPER_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>{t(m.nameKey)}</option>
                ))}
              </Select>
            </Field>
            <More summary={t('aiProvider.advanced')}>
              <Field className="max-w-md" label={t('aiProvider.customEndpoint')}>
                <Input value={sttLocalEndpoint} onChange={(e) => setSttLocalEndpoint(e.target.value)} placeholder="http://localhost:8000" />
              </Field>
              <Field className="max-w-md" label={t('aiProvider.customModelOverride')}>
                <Input value={sttLocalModel} onChange={(e) => setSttLocalModel(e.target.value)} placeholder="Systran/faster-whisper-large-v3" />
              </Field>
            </More>
          </>
        ))}

      <Button busy={sttSaving} onClick={handleSaveStt}>{t(sttSaving ? 'aiProvider.saving' : 'aiProvider.saveVoiceSettings')}</Button>
    </Disclosure>
  )
}
