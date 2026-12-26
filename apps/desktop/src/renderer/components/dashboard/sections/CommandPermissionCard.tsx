import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { useToast } from '../../../contexts/ToastContext'
import { useGatewayRequest } from '../../../gateway/app-gateway'
import { errorMessage } from '../../../gateway/gateway-client'
import { loadCommandPermission, saveCommandMode } from '../../../lib/commandPermission'
import {
  APP_APPROVED_COMMANDS,
  COMMAND_MODES,
  type CommandMode,
  type CommandPermission,
  type CommandState,
} from '../../../../shared/commandPermission'
import { sentences } from '../../../lib/sentences'
import { Button } from '../../ui/button'
import { Choices } from '../../ui/choice'
import { Notice } from '../../ui/notice'
import { Section } from '../../ui/page'
import { Loading } from '../../ui/states'
import { OfflineNote } from '../OfflineNote'

export function CommandPermissionCard() {
  const { t, i18n } = useTranslation()
  const { addToast } = useToast()
  const request = useGatewayRequest()
  const [current, setCurrent] = useState<CommandPermission | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState<CommandMode | null>(null)

  const load = useCallback(async () => {
    if (!request) {
      setCurrent(null)
      return
    }
    try {
      setCurrent(await loadCommandPermission(request))
      setError(null)
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [request])

  useEffect(() => {
    void load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [load])

  const choose = async (mode: CommandMode) => {
    if (!request) return
    setSaving(mode)
    try {
      await saveCommandMode(request, mode)
      addToast(t('tools.saved'), 'success', 3000)
    } catch (err) {
      addToast(`${t('tools.commandSaveFailed')} ${errorMessage(err)}`, 'error')
    } finally {
      await load()
      setSaving(null)
    }
  }

  const stateLabel = (state: CommandState) =>
    t(state === 'auto' ? 'tools.commandAutoShort' : state === 'askAlways' ? 'tools.commandAskAlwaysShort' : `tools.command_${state}`)

  const notes: string[] = []
  if (current) {
    if (current.blockedByTools) notes.push(t('tools.commandBlockedByTools'))
    if (current.state === 'auto') notes.push(t('tools.commandAuto'))
    if (current.state === 'askAlways') notes.push(t('tools.commandAskAlways'))
    if (current.state === 'mixed') {
      const assistants = Object.entries(current.perAgent).map(([id, state]) => `${id}: ${stateLabel(state)}`)
      notes.push(t('tools.commandMixed', { list: assistants.join(', ') }))
    }
    if (current.otherDevice) notes.push(t('tools.commandOtherDevice'))
  }
  const usesApprovedList = current?.state === 'allowlist' || current?.state === 'ask'

  return (
    <Section title={t('tools.commandTitle')} text={t('tools.commandDesc')}>
      {!request && <OfflineNote>{t('tools.commandOffline')}</OfflineNote>}
      {request && !current && !error && <Loading />}
      {error && <Notice tone="bad" title={t('tools.commandLoadFailed')}>{error}</Notice>}
      {notes.map((note) => <Notice key={note} tone="warn">{note}</Notice>)}
      {usesApprovedList && current.appListActive && (
        <Notice
          tone="warn"
          actions={
            <Button size="sm" disabled={saving !== null} onClick={() => choose(current.state as CommandMode)}>
              {t('tools.commandAppListRemove')}
            </Button>
          }
        >
          {t('tools.commandAppList', { count: APP_APPROVED_COMMANDS.length })}
        </Notice>
      )}
      {current && (
        <Choices
          label={t('tools.commandTitle')}
          value={COMMAND_MODES.find((mode) => mode === current.state) ?? null}
          disabled={saving !== null}
          onChange={(mode) => mode !== current.state && choose(mode)}
          options={COMMAND_MODES.map((mode) => ({
            value: mode,
            title: t(`tools.command_${mode}`),
            // The mark moves only once the choice is saved: until then, the earlier one still applies.
            badge: mode === saving && <Loader2 aria-hidden className="h-4 w-4 animate-spin text-soft" />,
            text: sentences(
              i18n.language,
              t(`tools.command_${mode}_desc`),
              mode === current.state && usesApprovedList && t('tools.commandApprovedCount', { total: current.approvedCount }),
            ),
          }))}
        />
      )}
    </Section>
  )
}
