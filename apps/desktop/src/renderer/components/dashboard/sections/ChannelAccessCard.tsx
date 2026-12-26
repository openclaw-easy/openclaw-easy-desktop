import { useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  DM_POLICIES,
  GROUP_SCOPES,
  accessProblem,
  isRoomId,
  type AccessChange,
  type ChannelAccess,
  type DmPolicy,
  type GroupAccess,
  type GroupScope,
} from '../../../../shared/channelAccess'
import { Button, IconButton } from '../../ui/button'
import { Checkbox } from '../../ui/choice'
import { Field, Input, Select } from '../../ui/field'
import { Notice, Status } from '../../ui/notice'
import { Card } from '../../ui/page'

/** What each chat app calls the place many people write in. */
const ROOM_KIND: Record<string, 'server' | 'channel'> = { discord: 'server', slack: 'channel' }

interface IdListProps {
  label?: string
  values: string[]
  onChange: (next: string[]) => void
  placeholder: string
  hint: string
  accepts?: (id: string) => boolean
  nameOf?: (id: string) => string | undefined
  /** People marked as the owner; leave out where that cannot be chosen. */
  owners?: { ids: string[]; onChange: (next: string[]) => void }
}

function IdList({ label, values, onChange, placeholder, hint, accepts, nameOf, owners }: IdListProps) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState('')
  const id = draft.trim()
  const rejected = id !== '' && accepts !== undefined && !accepts(id)
  const add = () => {
    if (!id || rejected) return
    if (!values.includes(id)) onChange([...values, id])
    setDraft('')
  }
  return (
    <div>
      {label && <p className="mb-1.5 text-sm font-semibold text-ink">{label}</p>}
      {values.length > 0 && (
        <ul className="mb-2.5 divide-y rounded-ctl border">
          {values.map((value) => (
            <li key={value} className="flex min-h-11 items-center gap-3 py-1 pl-3 pr-1.5 text-sm">
              <span className="min-w-0 flex-1 break-all">
                {nameOf?.(value) && <span className="mr-2 font-semibold text-ink">{nameOf(value)}</span>}
                {value}
              </span>
              {owners && (
                <Checkbox
                  className="shrink-0"
                  checked={owners.ids.includes(value)}
                  onChange={(event) =>
                    owners.onChange(event.target.checked ? [...owners.ids, value] : owners.ids.filter((other) => other !== value))
                  }
                >
                  {t('access.thisIsMe')}
                </Checkbox>
              )}
              <IconButton
                icon={X}
                label={t('access.removeId', { id: nameOf?.(value) ?? value })}
                onClick={() => onChange(values.filter((other) => other !== value))}
              />
            </li>
          ))}
        </ul>
      )}
      <Field label={<span className="sr-only">{placeholder}</span>} hint={hint} error={rejected && hint}>
        <Input
          value={draft}
          placeholder={placeholder}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') add()
          }}
          onBlur={add}
        />
      </Field>
    </div>
  )
}

interface Props {
  mark?: ReactNode
  name: string
  access: ChannelAccess
  nameOf: (id: string) => string | undefined
  onSave: (change: AccessChange) => Promise<boolean>
}

export function ChannelAccessCard({ mark, name, access, nameOf, onSave }: Props) {
  const { t } = useTranslation()
  const [change, setChange] = useState<AccessChange>({})
  const [saving, setSaving] = useState(false)

  const view: ChannelAccess = { ...access, ...change }
  const { groups } = view
  const dirty = JSON.stringify(view) !== JSON.stringify(access)
  const problem = accessProblem(view)
  // The Gateway keeps its own approvals, cannot list them, and ignores them once only the list counts.
  const forgetsApprovals = access.dmPolicy === 'pairing' && view.dmPolicy === 'allowlist'
  const warning = view.dmPolicy === 'open' ? 'access.openWarning' : forgetsApprovals ? 'access.listOnlyWarning' : null
  const kind = ROOM_KIND[view.channelId] ?? 'group'
  const setGroups = (part: Partial<GroupAccess>) => {
    if (groups) setChange({ ...change, groups: { ...groups, ...part } })
  }

  const save = async () => {
    setSaving(true)
    try {
      if (await onSave(change)) setChange({})
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card data-testid={`access-${view.channelId}`} role="group" aria-labelledby={`access-${view.channelId}`} className="space-y-5">
      <h2 id={`access-${view.channelId}`} className="flex items-center gap-3 text-lg">
        {mark}
        {name}
        {!view.enabled && <Status tone="off">{t('access.disabledBadge')}</Status>}
      </h2>

      <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <Field label={t('access.dmPolicy')}>
            <Select value={view.dmPolicy} onChange={(event) => setChange({ ...change, dmPolicy: event.target.value as DmPolicy })}>
              {DM_POLICIES.map((policy) => <option key={policy} value={policy}>{t(`access.dm.${policy}`)}</option>)}
            </Select>
          </Field>
          {warning && <Notice tone="warn">{t(warning)}</Notice>}
          {(view.dmPolicy === 'pairing' || view.dmPolicy === 'allowlist') && (
            <IdList
              label={t('access.people')}
              values={view.allowFrom}
              onChange={(allowFrom) => setChange({ ...change, allowFrom })}
              placeholder={t('access.addPerson')}
              hint={t('access.personHint')}
              nameOf={nameOf}
              owners={{ ids: view.owners, onChange: (owners) => setChange({ ...change, owners }) }}
            />
          )}
          {view.owners.some((id) => !access.owners.includes(id)) && <Notice tone="warn">{t('access.ownerMeaning')}</Notice>}
        </div>

        {groups && (
          <div className="min-w-0 space-y-4">
            <Field label={t(`access.${kind}.title`)}>
              <Select value={groups.scope} onChange={(event) => setGroups({ scope: event.target.value as GroupScope })}>
                {GROUP_SCOPES.map((scope) => <option key={scope} value={scope}>{t(`access.${kind}.${scope}`)}</option>)}
              </Select>
            </Field>
            {groups.scope === 'listed' && (
              <IdList
                values={groups.rooms}
                onChange={(rooms) => setGroups({ rooms })}
                placeholder={t(`access.${kind}.add`)}
                hint={t(`access.roomId.${view.channelId}`)}
                accepts={(id) => isRoomId(view.channelId, id)}
              />
            )}
            {groups.scope !== 'none' && (
              <>
                {groups.people && (
                  <Field label={t('access.members')}>
                    <Select
                      value={groups.everyone ? 'everyone' : 'listed'}
                      onChange={(event) => setGroups({ everyone: event.target.value === 'everyone' })}
                    >
                      <option value="everyone">{t('access.membersEveryone')}</option>
                      <option value="listed">{t('access.membersListed')}</option>
                    </Select>
                  </Field>
                )}
                {groups.people && !groups.everyone && (
                  <IdList
                    values={groups.people}
                    onChange={(people) => setGroups({ people })}
                    placeholder={t('access.addPerson')}
                    hint={t('access.personHint')}
                    nameOf={nameOf}
                  />
                )}
                <Checkbox checked={groups.requireMention} onChange={(event) => setGroups({ requireMention: event.target.checked })}>
                  {t('access.mentionOnly')}
                </Checkbox>
              </>
            )}
          </div>
        )}
      </div>

      {dirty && (
        <div className="flex items-center justify-end gap-4 border-t pt-4">
          {problem && <p className="text-sm text-warn">{t(problem === 'rooms' ? `access.${kind}.needed` : 'access.personNeeded')}</p>}
          <Button variant="primary" busy={saving} disabled={problem !== null} onClick={save}>{t('common.save')}</Button>
        </div>
      )}
    </Card>
  )
}
