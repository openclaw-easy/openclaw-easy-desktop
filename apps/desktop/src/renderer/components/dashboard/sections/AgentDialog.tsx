import { useEffect, useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AppProviderConfig } from '../../../../shared/appConfig'
import { getPrimaryModel } from '../../../../shared/modelRef'
import { useGatewayRequest } from '../../../gateway/app-gateway'
import { errorMessage } from '../../../gateway/gateway-client'
import { createAgent } from '../../../lib/agents'
import { modelChoices, modelName } from '../../../lib/modelChoices'
import { Button, IconButton } from '../../ui/button'
import { Dialog } from '../../ui/dialog'
import { More } from '../../ui/disclosure'
import { Field, Input } from '../../ui/field'
import { Notice } from '../../ui/notice'
import { ModelSelect } from '../ModelSelect'

export interface Agent {
  id: string
  name: string
  model: string
  usesUsualModel?: boolean
  fallbacks?: string[]
}

interface AgentDialogProps {
  /** Null for a new one. */
  agent: Agent | null
  onClose: () => void
  onSaved: () => void
  /** The new agent exists, but its models are not saved yet. */
  onCreated: () => void
  onChooseAI: () => void
}

const FORM_ID = 'agent-form'

export function AgentDialog({ agent, onClose, onSaved, onCreated, onChooseAI }: AgentDialogProps) {
  const { t } = useTranslation()
  const request = useGatewayRequest()
  /** Empty for the usual model. */
  const savedModel = !agent || agent.usesUsualModel ? '' : agent.model
  const savedFallbacks = agent?.fallbacks ?? []
  const [name, setName] = useState('')
  const [createdId, setCreatedId] = useState<string | null>(null)
  const isNew = !agent && !createdId
  const [model, setModel] = useState(savedModel)
  const [fallbacks, setFallbacks] = useState(savedFallbacks)
  const [localModels, setLocalModels] = useState<string[] | null>(null)
  const [appConfig, setAppConfig] = useState<AppProviderConfig | null>(null)
  const [usual, setUsual] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    window.electronAPI.getConfig().then(setAppConfig, () => undefined)
    window.electronAPI.getOpenClawConfig().then(({ config }) => setUsual(getPrimaryModel(config?.agents?.defaults) ?? null), () => undefined)
    window.electronAPI.getInstalledModels().then((installed) => setLocalModels(installed.map(({ id }) => id)), () => setLocalModels([]))
  }, [])

  const offered = modelChoices({ config: appConfig, localModels: localModels ?? [] })
  const hasNone = offered.length === 0 && !model && !usual && localModels !== null

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      if (isNew) {
        const created = await createAgent(request!, name, { model, fallbacks })
        if (!created.success) {
          setCreatedId(created.agentId)
          onCreated()
          throw new Error(created.error)
        }
      } else {
        const result = await window.electronAPI.updateAgent(agent?.id ?? createdId!, agent
          ? {
              // Only what changed: an agent without a model of its own follows the default.
              ...(model !== savedModel ? { model } : {}),
              ...(fallbacks.join() !== savedFallbacks.join() ? { fallbacks } : {}),
            }
          : { model, fallbacks })
        if (!result.success) throw new Error(result.error)
      }
      onSaved()
    } catch (caught) {
      setError(errorMessage(caught))
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      title={isNew ? t('agents.new') : t('agents.changeTitle', { name: agent?.name ?? name.trim() })}
      text={isNew && t('agents.newText')}
      dismissable={!saving}
      closeOnBackdropClick={false}
      onClose={onClose}
      actions={
        <>
          <Button disabled={saving} onClick={onClose}>{t('common.cancel')}</Button>
          <Button
            variant="primary"
            type="submit"
            form={FORM_ID}
            busy={saving}
            disabled={!(model || usual) || (isNew && (!name.trim() || !request))}
          >
            {t(isNew ? 'common.create' : 'common.save')}
          </Button>
        </>
      }
    >
      <form id={FORM_ID} onSubmit={save} className="space-y-5">
        {isNew && (
          <Field label={t('agents.name')} hint={t('agents.nameHint')}>
            <Input value={name} maxLength={60} placeholder={t('agents.namePlaceholder')} onChange={(event) => setName(event.target.value)} />
          </Field>
        )}
        {hasNone ? (
          <Notice tone="warn" inline actions={<Button size="sm" onClick={onChooseAI}>{t('aiChoice.choose')}</Button>}>{t('agents.noModels')}</Notice>
        ) : (
          <>
            <Field label={t('agents.model')}>
              <ModelSelect
                value={model}
                choices={offered}
                none={agent?.id === 'main' ? undefined : usual ? t('chat.usualModel', { model: modelName(usual) }) : t('chat.usual')}
                onChange={setModel}
              />
            </Field>
            <More open={savedFallbacks.length > 0} summary={t('agents.backups')}>
              <p className="text-soft">{t('agents.backupsText')}</p>
              {fallbacks.length > 0 && (
                <ol className="divide-y rounded-ctl border">
                  {fallbacks.map((ref, index) => (
                    <li key={ref} className="flex items-center gap-3 py-1 pl-3 pr-1">
                      <span className="tabular-nums text-soft">{index + 1}.</span>
                      <span className="min-w-0 flex-1 truncate text-ink">{modelName(ref)}</span>
                      <IconButton
                        icon={X}
                        label={`${t('agents.removeBackup')}: ${modelName(ref)}`}
                        tooltip={t('agents.removeBackup')}
                        onClick={() => setFallbacks(fallbacks.filter((other) => other !== ref))}
                      />
                    </li>
                  ))}
                </ol>
              )}
              <ModelSelect
                label={t('agents.addBackup')}
                value=""
                none={t('agents.addBackup')}
                choices={offered.filter(({ ref }) => ref !== model && !fallbacks.includes(ref))}
                onChange={(ref) => ref && setFallbacks([...fallbacks, ref])}
              />
            </More>
          </>
        )}
        {error !== null && <Notice tone="bad" title={t(createdId ? 'agents.modelFailed' : 'agents.saveFailed')}>{error}</Notice>}
      </form>
    </Dialog>
  )
}
