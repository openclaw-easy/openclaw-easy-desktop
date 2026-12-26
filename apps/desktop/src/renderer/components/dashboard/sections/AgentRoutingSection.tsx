import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { MessageCircle, Plus, Trash2 } from 'lucide-react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { AgentBinding } from '../../../../shared/agentRouting'
import { chatAppName } from '../../../lib/chatAppName'
import { useChannelStatusStore } from '../../../stores/channelStatusStore'
import { Button, IconButton } from '../../ui/button'
import { getChannelIcon } from '../../ui/channel-icons'
import { ConfirmDialog, Dialog } from '../../ui/dialog'
import { Field, Select } from '../../ui/field'
import { Notice } from '../../ui/notice'
import { Row, Rows, Section } from '../../ui/page'
import { Loading } from '../../ui/states'

type AgentName = { id: string; name: string }

const FORM_ID = 'add-routing-rule'

/** Which messages of the chat app a rule covers, in words. */
function describeScope(t: TFunction, { accountId, peer, guildId, teamId, roles }: AgentBinding['match']): string {
  const account = accountId?.trim() || 'default'
  const parts = [
    account === '*'
      ? t('agentRouting.allAccounts')
      : account === 'default'
        ? t('agentRouting.defaultAccountOnly')
        : t('agentRouting.account', { id: account }),
  ]
  if (peer) parts.push(t(`agentRouting.${peer.kind === 'channel' ? 'channelOnly' : peer.kind}`, { id: peer.id }))
  if (guildId) parts.push(t('agentRouting.server', { id: guildId }))
  if (teamId) parts.push(t('agentRouting.team', { id: teamId }))
  if (roles?.length) parts.push(t('agentRouting.roles', { ids: roles.join(', ') }))
  return parts.join(', ')
}

export function AgentRoutingSection({ agents }: { agents: AgentName[] }) {
  const { t } = useTranslation()
  const statuses = useChannelStatusStore((store) => store.statuses)
  const [rules, setRules] = useState<AgentBinding[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<AgentBinding | null>(null)
  const [busy, setBusy] = useState(false)

  const names = ({ agentId, match }: AgentBinding) => ({
    agent: agents.find((agent) => agent.id === agentId)?.name ?? agentId,
    app: chatAppName(t, match.channel),
  })
  const channels = [...new Set([...Object.keys(statuses), ...(rules ?? []).map((rule) => rule.match.channel)])]

  const load = useCallback(async () => {
    try {
      const listed = await window.electronAPI.listAgentBindings()
      setRules(listed.bindings)
      setError(listed.success ? null : (listed.error ?? ''))
    } catch (caught) {
      setRules((shown) => shown ?? [])
      setError(caught instanceof Error ? caught.message : String(caught))
    }
  }, [])
  // Deleting an agent also removes its rules.
  useEffect(() => void load(), [load, agents])

  const remove = async () => {
    if (!removing) return
    setBusy(true)
    try {
      const result = await window.electronAPI.removeAgentBinding(removing)
      if (result.success === false) setError(result.error ?? '')
      else await load()
    } finally {
      setBusy(false)
      setRemoving(null)
    }
  }

  return (
    <Section
      title={t('agentRouting.title')}
      text={t('agentRouting.subtitle')}
      actions={<Button size="sm" icon={Plus} disabled={!rules || channels.length === 0} onClick={() => setAdding(true)}>{t('agentRouting.add')}</Button>}
    >
      {error !== null && <Notice tone="bad" title={t('agentRouting.failed')}>{error}</Notice>}
      {!rules && <Loading />}
      {rules?.length === 0 && <p className="text-sm">{t(channels.length === 0 ? 'agentRouting.noChannels' : 'agentRouting.none')}</p>}
      {rules && rules.length > 0 && (
        <Rows>
          {rules.map((rule, index) => {
            const Icon = getChannelIcon(rule.match.channel) ?? MessageCircle
            const title = t('agentRouting.rule', names(rule))
            return (
              <Row
                key={index}
                mark={<Icon className="h-7 w-7 shrink-0" />}
                title={title}
                text={describeScope(t, rule.match)}
                actions={
                  <IconButton danger icon={Trash2} label={`${t('agentRouting.remove')}: ${title}`} tooltip={t('agentRouting.remove')} onClick={() => setRemoving(rule)} />
                }
              />
            )
          })}
        </Rows>
      )}

      {removing && (
        <ConfirmDialog
          open
          title={t('agentRouting.removeTitle')}
          text={t('agentRouting.removeText', names(removing))}
          confirm={t('agentRouting.remove')}
          busy={busy}
          onConfirm={() => void remove()}
          onClose={() => setRemoving(null)}
        />
      )}
      {adding && (
        <AddRuleDialog
          channels={channels}
          agents={agents}
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false)
            void load()
          }}
        />
      )}
    </Section>
  )
}

function AddRuleDialog({ channels, agents, onClose, onAdded }: {
  channels: string[]
  agents: AgentName[]
  onClose: () => void
  onAdded: () => void
}) {
  const { t } = useTranslation()
  const [channel, setChannel] = useState('')
  const [agentId, setAgentId] = useState('')
  const [accountId, setAccountId] = useState('*')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    const result = await window.electronAPI.addAgentBinding({ agentId, match: { channel, accountId } })
    setSaving(false)
    if (result.success) return onAdded()
    const other = result.success === false ? result.conflictWith : undefined
    const agent = agents.find(({ id }) => id === other)?.name ?? other
    setError(other ? t('agentRouting.conflict', { agent }) : ((result.success === false && result.error) || ''))
  }

  const select = (label: string, value: string, onChange: (value: string) => void, options: Array<[string, string]>) => (
    <Field label={label}>
      <Select value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </Select>
    </Field>
  )

  return (
    <Dialog
      open
      title={t('agentRouting.add')}
      dismissable={!saving}
      closeOnBackdropClick={false}
      onClose={onClose}
      actions={
        <>
          <Button disabled={saving} onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" type="submit" form={FORM_ID} busy={saving} disabled={!channel || !agentId}>{t('common.add')}</Button>
        </>
      }
    >
      <form id={FORM_ID} onSubmit={save} className="space-y-5">
        {select(t('agentRouting.channel'), channel, setChannel, [
          ['', t('agentRouting.choose')],
          ...channels.map((id): [string, string] => [id, chatAppName(t, id)]),
        ])}
        {select(t('agentRouting.agent'), agentId, setAgentId, [
          ['', t('agentRouting.choose')],
          ...agents.map((agent): [string, string] => [agent.id, agent.name]),
        ])}
        {select(t('agentRouting.appliesTo'), accountId, setAccountId, [
          ['*', t('agentRouting.allAccounts')],
          ['default', t('agentRouting.defaultAccountOnly')],
        ])}
        {error !== null && <Notice tone="bad" title={t('agentRouting.notAdded')}>{error}</Notice>}
      </form>
    </Dialog>
  )
}
