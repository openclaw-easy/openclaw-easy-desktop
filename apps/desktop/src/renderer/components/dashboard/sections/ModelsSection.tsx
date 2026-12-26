import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Check, Download, ExternalLink, FolderOpen, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  hasAppleChip,
  localModelId,
  localModelName,
  modelsFor,
  type Computer,
  type InstalledModel,
  type ModelActionResult,
  type ModelDownloadProgress,
  type OfferedModel,
} from '../../../../shared/localModels'
import { useToast } from '../../../contexts/ToastContext'
import { useGatewayRequest } from '../../../gateway/app-gateway'
import { chooseAI, type ChoiceResult } from '../../../lib/aiChoice'
import { sentences } from '../../../lib/sentences'
import { Button, IconButton } from '../../ui/button'
import { ConfirmDialog } from '../../ui/dialog'
import { Input } from '../../ui/field'
import { Badge, Notice, Status, type Tone } from '../../ui/notice'
import { Card, Page, Row, Rows, Section } from '../../ui/page'
import { Progress } from '../../ui/progress'
import { Loading } from '../../ui/states'
import { ChoiceOutcome } from '../ChoiceOutcome'

const LIBRARY = 'https://ollama.com/search?c=tools'
/** Long enough to read what to do about it. */
const FAILURE_MS = 30_000

interface ModelsSectionProps {
  onGoToAgents: () => void
  onConnectChatApp: () => void
}

interface State {
  computer: Computer
  hasOllama: boolean
  installed: InstalledModel[]
  inUse?: string
}

async function loadState(): Promise<State> {
  const [computer, hasOllama, config] = await Promise.all([
    window.electronAPI.getSystemInfo(),
    window.electronAPI.checkOllamaAvailable(),
    window.electronAPI.getConfig(),
  ])
  return {
    computer,
    hasOllama,
    installed: hasOllama ? await window.electronAPI.getInstalledModels() : [],
    inUse: config?.aiProvider === 'local' && config.local?.model ? localModelId(config.local.model) : undefined,
  }
}

export function ModelsSection({ onGoToAgents, onConnectChatApp }: ModelsSectionProps) {
  const { t, i18n } = useTranslation()
  const { addToast } = useToast()
  const request = useGatewayRequest()
  const [state, setState] = useState<State | null>(null)
  const [downloads, setDownloads] = useState<Record<string, ModelDownloadProgress>>({})
  const [testing, setTesting] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<ChoiceResult | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)

  const load = useCallback(async () => setState(await loadState()), [])

  useEffect(() => void load(), [load])

  // Notice by itself when the user has installed Ollama.
  const waiting = state?.hasOllama === false
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(load, 3000)
    return () => clearInterval(timer)
  }, [waiting, load])

  useEffect(
    () =>
      window.electronAPI.onModelInstallProgress((step) => {
        setDownloads(({ [step.modelName]: _, ...others }) =>
          step.status === 'ended' ? others : { ...others, [step.modelName]: step },
        )
        if (step.status === 'ended') void load()
      }),
    [load],
  )

  const offered = state ? modelsFor(state.computer) : []
  const size = (bytes: number) => {
    const [unit, inUnit] = bytes >= 1e9 ? ['gigabyte', bytes / 1e9] as const : ['megabyte', bytes / 1e6] as const
    return new Intl.NumberFormat(i18n.language, { style: 'unit', unit, maximumFractionDigits: bytes >= 1e9 ? 1 : 0 }).format(inUnit)
  }

  const failureText = (id: string, { reason, message, space }: ModelActionResult) => {
    if (space) return t('models.noSpace', { model: localModelName(id), needed: size(space.needed), free: size(space.free) })
    return t('models.failed', { model: localModelName(id), message: reason ? t(`models.${reason}`) : message })
  }

  const install = async (id: string) => {
    setDownloads((others) => ({ ...others, [id]: { modelName: id, progress: 0, status: 'preparing' } }))
    const result = await window.electronAPI.installModel(id)
    if (result.success) addToast(t('models.ready', { model: localModelName(id) }), 'success')
    else addToast(failureText(id, result), 'error', FAILURE_MS)
  }

  const remove = async (id: string) => {
    setRemoving(null)
    const result = await window.electronAPI.removeModel(id)
    if (!result.success) addToast(failureText(id, result), 'error', FAILURE_MS)
    await load()
  }

  const use = async (id: string) => {
    setTesting(id)
    setOutcome(null)
    const previous = (await window.electronAPI.getConfig()) ?? {}
    setOutcome(await chooseAI(request, { ...previous, aiProvider: 'local', local: { model: id } }, previous))
    setTesting(null)
    await load()
  }

  const installOllama = async () => {
    try {
      await window.electronAPI.installOllama()
      addToast(t('models.ollamaPageOpened'), 'success')
    } catch {
      addToast(t('models.installOllamaError'), 'error')
    }
  }

  const page = (content: ReactNode) => (
    <Page title={t('nav.localModels')} subtitle={t('models.subtitle')}>
      {testing && <Notice tone="info" busy>{t(request ? 'aiChoice.testing' : 'aiProvider.saving')}</Notice>}
      {outcome && (
        <ChoiceOutcome choice={{ aiProvider: 'local' }} outcome={outcome} onGoToAgents={onGoToAgents} onConnectChatApp={onConnectChatApp} />
      )}
      {content}
    </Page>
  )

  if (!state) return page(<Loading />)

  const { computer, installed, inUse } = state
  const suggestion = offered.find(({ suggested }) => suggested)

  if (!state.hasOllama) {
    return page(
      <Card className="space-y-4 p-6">
        <div>
          <h2 className="text-lg">{t('ollama.required')}</h2>
          <p className="mt-1 max-w-[70ch]">{t('ollama.description')}</p>
        </div>
        <ul className="space-y-1.5">
          {['ollama.benefitPrivate', 'ollama.benefitOffline', 'ollama.benefitFree'].map((benefit) => (
            <li key={benefit} className="flex items-start gap-2.5">
              <Check aria-hidden className="mt-1 h-4 w-4 shrink-0 text-ok" />
              {t(benefit)}
            </li>
          ))}
        </ul>
        <p>
          {suggestion
            ? t('models.suggestion', { memory: computer.ram, model: suggestion.name, size: size(suggestion.size) })
            : t('models.noneFits', { memory: computer.ram })}
        </p>
        <Button variant="primary" icon={ExternalLink} onClick={() => void installOllama()}>{t('ollama.installOllama')}</Button>
      </Card>,
    )
  }

  const available = offered.filter(({ id }) => !installed.some((model) => model.id === id))
  const otherDownloads = Object.values(downloads).filter(({ modelName }) => !available.some(({ id }) => id === modelName))

  return page(
    <>
      {installed.length > 0 && (
        <Section
          title={t('models.installed')}
          actions={<Button size="sm" variant="quiet" icon={FolderOpen} onClick={() => void window.electronAPI.openModelFolder()}>{t('models.openFolder')}</Button>}
        >
          <Rows>
            {installed.map(({ id, size: bytes }) => (
              <Row
                key={id}
                title={localModelName(id)}
                badge={
                  <>
                    {id === suggestion?.id && <Badge tone="info">{t('models.suggested')}</Badge>}
                    {id === inUse && <Status tone="ok">{t('aiChoice.inUse')}</Status>}
                  </>
                }
                text={size(bytes)}
                actions={
                  <>
                    {id !== inUse && (
                      <Button size="sm" busy={testing === id} disabled={testing !== null} aria-label={`${t('aiChoice.use')}: ${localModelName(id)}`} onClick={() => void use(id)}>{t('aiChoice.use')}</Button>
                    )}
                    <IconButton danger icon={Trash2} label={t('models.remove', { model: localModelName(id) })} disabled={testing !== null} onClick={() => setRemoving(id)} />
                  </>
                }
              />
            ))}
          </Rows>
        </Section>
      )}

      {available.length > 0 && (
        <Section
          title={t('models.forThisComputer')}
          text={sentences(
            i18n.language,
            t(suggestion ? 'models.intro' : 'models.noneFits', { memory: computer.ram }),
            suggestion && !hasAppleChip(computer) && t('models.graphics'),
          )}
        >
          <Rows>
            {available.filter(({ fit }) => suggestion || fit !== 'tooBig').map((model) => (
              <Row
                key={model.id}
                title={model.name}
                badge={
                  <>
                    {model.suggested && <Badge tone="info">{t('models.suggested')}</Badge>}
                    <Status tone={FIT_TONES[model.fit]}>{t(`models.fit.${model.fit}`)}</Status>
                  </>
                }
                text={
                  <>
                    <span className="block text-body">{t(`models.about.${model.about}`)}</span>
                    {t('models.facts', { size: size(model.size), memory: model.memory })}
                  </>
                }
                actions={
                  model.fit !== 'tooBig' && !downloads[model.id] && (
                    <Button size="sm" variant={model.suggested && installed.length === 0 ? 'primary' : 'secondary'} icon={Download} aria-label={`${t('models.download')}: ${model.name}`} onClick={() => void install(model.id)}>
                      {t('models.download')}
                    </Button>
                  )
                }
              >
                {downloads[model.id] && <DownloadState download={downloads[model.id]} />}
              </Row>
            ))}
          </Rows>
        </Section>
      )}

      <OtherModel onInstall={(id) => void install(id)}>
        {otherDownloads.length > 0 && (
          <Rows>
            {otherDownloads.map((download) => (
              <Row key={download.modelName} title={localModelName(download.modelName)}><DownloadState download={download} /></Row>
            ))}
          </Rows>
        )}
      </OtherModel>

      {removing && (
        <ConfirmDialog
          open
          title={t('models.remove', { model: localModelName(removing) })}
          text={t('models.confirmRemove')}
          confirm={t('common.delete')}
          onConfirm={() => void remove(removing)}
          onClose={() => setRemoving(null)}
        />
      )}
    </>,
  )
}

const FIT_TONES: Record<OfferedModel['fit'], Tone> = { fits: 'ok', slow: 'warn', tooBig: 'bad' }

function DownloadState({ download: { modelName, status, progress } }: { download: ModelDownloadProgress }) {
  const { t } = useTranslation()
  return (
    <div className="mt-3 space-y-1.5" role="status">
      <div className="flex justify-between text-sm">
        <span>{t(`models.${status}`)}</span>
        <span className="tabular-nums">{progress} %</span>
      </div>
      <Progress value={progress} label={localModelName(modelName)} />
    </div>
  )
}

/** Any model of Ollama's library, by its name there. */
function OtherModel({ onInstall, children }: { onInstall: (id: string) => void; children: ReactNode }) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  return (
    <Section
      title={t('models.other')}
      text={t('models.otherHint')}
      actions={<Button size="sm" variant="quiet" icon={ExternalLink} onClick={() => void window.electronAPI.openExternal(LIBRARY)}>{t('models.library')}</Button>}
    >
      <form
        className="flex gap-2.5"
        onSubmit={(event) => {
          event.preventDefault()
          onInstall(localModelId(name))
          setName('')
        }}
      >
        <Input className="flex-1" aria-label={t('models.otherName')} placeholder={t('models.otherName')} value={name} onChange={(event) => setName(event.target.value)} />
        <Button type="submit" icon={Download} disabled={!name.trim()}>{t('models.download')}</Button>
      </form>
      {children}
    </Section>
  )
}
