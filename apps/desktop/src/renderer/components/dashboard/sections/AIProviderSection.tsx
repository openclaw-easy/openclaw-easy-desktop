import { useEffect, useState } from 'react'
import { HardDrive, KeyRound, UserRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { chosenModel, type AppProviderConfig, type OwnKeyProvider } from '../../../../shared/appConfig'
import { localModelId } from '../../../../shared/localModels'
import { joinModelRef } from '../../../../shared/modelRef'
import { BYOK_PROVIDER_MODELS, defaultByokModelId } from '../../../../shared/providerModels'
import { useGatewayRequest } from '../../../gateway/app-gateway'
import { useAppConfig } from '../../../hooks/useAppConfig'
import { ACCOUNTS, chooseAI, type ChoiceResult } from '../../../lib/aiChoice'
import { OWN_KEY_PROVIDERS, modelChoices, modelName } from '../../../lib/modelChoices'
import { canCreatePictures } from '../../../lib/pictures'
import { sentences } from '../../../lib/sentences'
import { Button, TextButton } from '../../ui/button'
import { Segmented } from '../../ui/choice'
import { Disclosure } from '../../ui/disclosure'
import { Field, Input, SecretInput } from '../../ui/field'
import { Notice, Status } from '../../ui/notice'
import { Page, Section } from '../../ui/page'
import { ProviderIcon } from '../../ui/provider-icons'
import { Loading } from '../../ui/states'
import { AiSetupDialog } from '../AiSetupDialog'
import { ChoiceOutcome, providerName } from '../ChoiceOutcome'
import { ModelSelect } from '../ModelSelect'
import { VoiceSettings } from './VoiceSettings'

interface AIProviderSectionProps {
  assistantRunning: boolean
  onStartAssistant: () => Promise<void>
  onGoToAgents: () => void
  onGoToLocalModels: () => void
  onConnectChatApp: () => void
}

type Kind = NonNullable<AppProviderConfig['aiProvider']>
type Outcome = ChoiceResult & { choice: AppProviderConfig }

const CUSTOM = 'custom'

export function AIProviderSection(props: AIProviderSectionProps) {
  const { assistantRunning, onStartAssistant, onGoToLocalModels } = props
  const { t, i18n } = useTranslation()
  const request = useGatewayRequest()
  const { config, localModels, reload } = useAppConfig()
  const [open, setOpen] = useState<Kind | null>(null)
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [account, setAccount] = useState<(typeof ACCOUNTS)[number] | null>(null)
  const [pictures, setPictures] = useState<boolean | null>(null)

  useEffect(() => {
    if (config?.aiProvider) setOpen(config.aiProvider)
  }, [config?.aiProvider])

  useEffect(() => {
    if (!request || busy) return
    let left = false
    const load = () =>
      canCreatePictures(request)
        .catch(() => null)
        .then((answer) => !left && setPictures(answer))
    void load()
    // The Gateway needs a moment to notice a new sign-in or key.
    const later = setTimeout(load, 12_000)
    return () => {
      left = true
      clearTimeout(later)
    }
  }, [request, busy, config])

  const choose = async (choice: Partial<AppProviderConfig>) => {
    setBusy(true)
    setOutcome(null)
    // Something else, such as a new sign-in, may have been saved since this page was opened.
    const previous = (await window.electronAPI.getConfig()) ?? {}
    const next = { ...previous, ...choice }
    const result = await chooseAI(request, next, previous)
    setOutcome({ ...result, choice: next })
    await reload()
    setBusy(false)
  }

  if (!config) return <Loading className="h-full" />

  const current = chosenModel(config)
  const card = (kind: Kind) => ({
    open: open === kind,
    onToggle: () => setOpen(open === kind ? null : kind),
    badge: config.aiProvider === kind && <Status tone="ok">{t('aiChoice.inUse')}</Status>,
  })
  const form = { config, busy, onChoose: choose }

  return (
    <Page
      title={t('nav.aiProvider')}
      subtitle={
        current
          ? sentences(
              i18n.language,
              t('aiChoice.nowUses', { model: `${modelName(joinModelRef(current))} (${providerName(config)})` }),
              request && pictures !== null && t(pictures ? 'aiChoice.pictures' : 'aiChoice.noPictures'),
            )
          : t('aiChoice.subtitle')
      }
    >
      <div className="space-y-2.5">
        {busy && <Notice tone="info" busy>{t(request ? 'aiChoice.testing' : 'aiProvider.saving')}</Notice>}
        {outcome && <ChoiceOutcome {...props} choice={outcome.choice} outcome={outcome} />}

        <Disclosure {...card('account')} icon={UserRound} title={t('aiChoice.account')} text={t('aiChoice.accountDesc')}>
          <div className="flex flex-wrap gap-2.5">
            {ACCOUNTS.map((option) => (
              <Button
                key={option.signIn}
                disabled={busy}
                onClick={() => {
                  setOutcome(null)
                  setAccount(option)
                }}
              >
                <ProviderIcon provider={option.provider} size={18} />
                {option.name}
              </Button>
            ))}
          </div>
          {config.account && config.aiProvider !== 'account' && (
            <Button variant="primary" busy={busy} onClick={() => void choose({ aiProvider: 'account' })}>
              {t('aiChoice.useAgain', { name: config.account.name })}
            </Button>
          )}
        </Disclosure>

        <Disclosure {...card('byok')} icon={KeyRound} title={t('aiChoice.ownKey')} text={t('aiChoice.ownKeyDesc')}>
          <OwnKeyForm {...form} />
        </Disclosure>

        <Disclosure {...card('local')} icon={HardDrive} title={t('aiChoice.local')} text={t('aiChoice.localDesc')}>
          <LocalForm key={localModels.join()} {...form} localModels={localModels} onInstall={onGoToLocalModels} />
        </Disclosure>
      </div>

      {current && (
        <Section title={t('aiChoice.backup')} text={t('aiChoice.backupDesc')}>
          <ModelSelect
            className="max-w-md"
            label={t('aiChoice.backup')}
            value={config.backupModel ?? ''}
            none={t('aiChoice.backupNone')}
            disabled={busy}
            choices={modelChoices({ config, localModels }).filter(({ ref }) => ref !== joinModelRef(current))}
            onChange={(backupModel) => {
              void window.electronAPI.chooseAI({ ...config, backupModel }, { keyStored: true }).then(reload)
            }}
          />
        </Section>
      )}

      <VoiceSettings />

      {account && (
        <AiSetupDialog
          account={account}
          assistantRunning={assistantRunning}
          onStartAssistant={onStartAssistant}
          onSignedIn={async (signedInAccount) => {
            const saved = (await window.electronAPI.getConfig()) ?? {}
            await window.electronAPI.chooseAI({ ...saved, aiProvider: 'account', account: signedInAccount })
            await reload()
          }}
          onClose={() => setAccount(null)}
        />
      )}
    </Page>
  )
}

interface FormProps {
  config: AppProviderConfig
  busy: boolean
  onChoose: (choice: Partial<AppProviderConfig>) => Promise<void>
}

function UseButton({ inUse, busy, onClick }: { inUse: boolean; busy: boolean; onClick: () => void }) {
  const { t } = useTranslation()
  return (
    <Button variant={inUse ? 'secondary' : 'primary'} busy={busy} onClick={onClick}>
      {t(inUse ? 'aiChoice.testAgain' : 'aiChoice.use')}
    </Button>
  )
}

function OwnKeyForm({ config, busy, onChoose }: FormProps) {
  const { t } = useTranslation()
  // Files from before 2026-06-15 may name `anthropic`, which is no longer offered.
  const saved = config.byok && OWN_KEY_PROVIDERS[config.byok.provider] ? config.byok : undefined
  const [provider, setProvider] = useState<OwnKeyProvider>(saved?.provider ?? 'openai')
  const [keys, setKeys] = useState(config.byok?.apiKeys ?? {})
  const [model, setModel] = useState(saved?.model || defaultByokModelId(provider))
  const listed = BYOK_PROVIDER_MODELS[provider].models
  const isListed = listed.some(({ id }) => id === model)
  const { name, keyHint, keyPage } = OWN_KEY_PROVIDERS[provider]

  const inUse =
    config.aiProvider === 'byok' && saved?.provider === provider && saved.model === model && saved.apiKeys?.[provider] === keys[provider]

  const pick = (next: OwnKeyProvider) => {
    setProvider(next)
    setModel((saved?.provider === next && saved.model) || defaultByokModelId(next))
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        void onChoose({ aiProvider: 'byok', byok: { provider, model: model.trim(), apiKeys: keys } })
      }}
    >
      <Segmented
        label={t('aiProvider.provider')}
        value={provider}
        onChange={pick}
        options={(Object.keys(OWN_KEY_PROVIDERS) as OwnKeyProvider[]).map((id) => ({
          value: id,
          label: (
            <>
              <ProviderIcon provider={id} size={18} />
              {OWN_KEY_PROVIDERS[id].name}
            </>
          ),
        }))}
      />
      <Field
        className="max-w-md"
        label={t('aiProvider.apiKey')}
        hint={<TextButton onClick={() => void window.electronAPI.openExternal(keyPage)}>{t('aiChoice.getKey', { name })}</TextButton>}
      >
        <SecretInput
          key={provider}
          value={keys[provider] ?? ''}
          onChange={(event) => setKeys({ ...keys, [provider]: event.target.value })}
          placeholder={keyHint}
        />
      </Field>
      <Field className="max-w-md" label={t('aiProvider.model')}>
        <ModelSelect
          value={isListed ? model : CUSTOM}
          choices={[...listed.map(({ id, name: label }) => ({ ref: id, name: label })), { ref: CUSTOM, name: t('aiProvider.custom') }]}
          onChange={(next) => setModel(next === CUSTOM ? '' : next)}
        />
      </Field>
      {!isListed && (
        <Field className="max-w-md" label={t('aiProvider.customModel')}>
          <Input value={model} onChange={(event) => setModel(event.target.value)} placeholder="gemini-2.5-pro" />
        </Field>
      )}
      <Button variant={inUse ? 'secondary' : 'primary'} type="submit" busy={busy} disabled={!keys[provider]?.trim() || !model.trim()}>
        {t(inUse ? 'aiChoice.testAgain' : 'aiChoice.saveAndTest')}
      </Button>
    </form>
  )
}

function LocalForm({ config, busy, onChoose, localModels, onInstall }: FormProps & { localModels: string[]; onInstall: () => void }) {
  const { t } = useTranslation()
  const chosen = config.aiProvider === 'local' && config.local?.model ? localModelId(config.local.model) : undefined
  const [model, setModel] = useState(chosen ?? localModels[0])
  if (!model) {
    return (
      <>
        <p>{t('aiChoice.localNone')}</p>
        <Button variant="primary" onClick={onInstall}>{t('aiChoice.localInstall')}</Button>
      </>
    )
  }
  const names = new Set([...localModels, model])
  return (
    <>
      <Field className="max-w-md" label={t('aiProvider.model')} hint={<TextButton onClick={onInstall}>{t('aiChoice.localInstall')}</TextButton>}>
        <ModelSelect
          value={model}
          choices={[...names].map((id) => ({ ref: id, name: localModels.includes(id) ? id : t('aiProvider.notInstalled', { model: id }) }))}
          onChange={setModel}
        />
      </Field>
      <UseButton inUse={chosen === model} busy={busy} onClick={() => void onChoose({ aiProvider: 'local', local: { model } })} />
    </>
  )
}
