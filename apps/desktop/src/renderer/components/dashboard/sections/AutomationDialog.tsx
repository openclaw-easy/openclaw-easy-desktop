import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast } from '../../../contexts/ToastContext'
import {
  createParams,
  describeSchedule,
  destinationValue,
  isChat,
  loadDestinations,
  newForm,
  readForm,
  updatePatch,
  type Automation,
  type AutomationForm,
  type Destination,
  type Repeat,
} from '../../../lib/automations'
import type { GatewayRequest } from '../../../stores/gatewayStore'
import { askBeforeLosing, useUnsaved } from '../../../stores/unsavedStore'
import { errorMessage } from '../../../gateway/gateway-client'
import { Button } from '../../ui/button'
import { Dialog } from '../../ui/dialog'
import { Field, Input, Select, Textarea } from '../../ui/field'
import { Notice } from '../../ui/notice'
import { OfflineNote } from '../OfflineNote'

const FORM_ID = 'automation-form'

const REPEATS: Array<[Repeat, string]> = [
  ['once', 'automations.repeatOnce'],
  ['daily', 'automations.repeatDaily'],
  ['weekdays', 'automations.repeatWeekdays'],
  ['weekly', 'automations.repeatWeekly'],
  ['monthly', 'automations.repeatMonthly'],
  ['hours', 'automations.repeatHours'],
  ['minutes', 'automations.repeatMinutes'],
  ['custom', 'automations.repeatCustom'],
]

const ERRORS = {
  message: 'automations.errorMessage',
  time: 'automations.errorTime',
  past: 'automations.errorPast',
  destination: 'automations.errorDestination',
}

interface AutomationDialogProps {
  /** Null while the assistant does not run. What was typed stays. */
  request: GatewayRequest | null
  /** The automation to edit, or null for a new one. */
  job: Automation | null
  /** Where the edited automation sends its result now, in words. */
  currentPlace: string
  agents: Array<{ id: string; name: string }>
  defaultAgentId: string
  onClose: () => void
  onSaved: () => void
}

export function AutomationDialog({ request, job, currentPlace, agents, defaultAgentId, onClose, onSaved }: AutomationDialogProps) {
  const { t, i18n } = useTranslation()
  const { addToast } = useToast()
  const [form, setForm] = useState<AutomationForm>(() => (job ? readForm(job) : newForm()))
  const [destinations, setDestinations] = useState<Destination[] | null>(null)
  const [connected, setConnected] = useState<string[]>([])
  const [failure, setFailure] = useState<{ title: string; text: string } | null>(null)
  /** The field that has to be filled in or changed first. */
  const [invalid, setInvalid] = useState<{ error: keyof typeof ERRORS } | null>(null)
  const [changed, setChanged] = useState(false)
  useUnsaved(changed)
  const formRef = useRef<HTMLFormElement>(null)
  const failureRef = useRef<HTMLDivElement>(null)
  const [saving, setSaving] = useState(false)
  const set = (fields: Partial<AutomationForm>) => {
    setForm((current) => ({ ...current, ...fields }))
    setInvalid(null)
    setChanged(true)
  }
  const agentId = form.agentId || defaultAgentId

  useEffect(() => {
    let cancelled = false
    setDestinations(null)
    setFailure(null)
    if (!request) return
    loadDestinations(request, agentId)
      .then((found) => {
        if (cancelled) return
        setDestinations(found.destinations)
        setConnected(found.connected)
        setForm((current) => {
          if (job && current.destination === 'current') {
            return { ...current, destination: destinationValue(job, found.destinations) }
          }
          const known = current.destination === '' || found.destinations.some((d) => d.value === current.destination)
          return known ? current : { ...current, destination: '' }
        })
      })
      .catch((reason) => {
        if (cancelled) return
        setDestinations([{ value: 'here' }])
        setFailure({ title: t('automations.chatsFailed'), text: errorMessage(reason) })
      })
    return () => { cancelled = true }
  }, [request, agentId, job, t])

  useEffect(() => {
    if (invalid) formRef.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus()
  }, [invalid])
  useEffect(() => {
    if (failure) failureRef.current?.scrollIntoView({ block: 'nearest' })
  }, [failure])

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (saving || !request || !destinations) return
    const chosen = agents.length > 1 ? { ...form, agentId } : form
    const result = job ? updatePatch(job, chosen, destinations) : createParams(chosen, destinations)
    if ('error' in result) {
      setInvalid({ error: result.error })
      return
    }
    setSaving(true)
    setFailure(null)
    try {
      if ('params' in result) {
        const created = await request('cron.add', result.params)
        if (created?.warning) addToast(created.warning, 'info', 15000)
      } else if (Object.keys(result.patch).length > 0) {
        await request('cron.update', {
          id: job!.id,
          patch: result.patch,
          ...(job!.configRevision ? { expectedConfigRevision: job!.configRevision } : {}),
        })
      }
      addToast(t('automations.saved'), 'success', 3000)
      onSaved()
    } catch (reason) {
      setFailure({ title: t('automations.saveFailed'), text: errorMessage(reason) })
      setSaving(false)
    }
  }

  const { repeat } = form
  const wrong = invalid?.error
  const wrongField = wrong === 'past' || (wrong === 'time' && repeat === 'once' && !form.date) ? 'date' : wrong
  const problem = (field: typeof wrongField) => (wrong && field === wrongField ? t(ERRORS[wrong]) : undefined)
  const part = (label: string, control: ReactElement, hint?: string, error?: string) => (
    <Field label={label} hint={hint} error={error} className="min-w-[140px] flex-1">{control}</Field>
  )
  const keepsSchedule = job !== null && readForm(job).repeat === 'keep'
  const weekdays = [1, 2, 3, 4, 5, 6, 0].map((day) => ({
    day,
    // 3 January 2027 is a Sunday.
    name: new Intl.DateTimeFormat(i18n.language, { weekday: 'long' }).format(new Date(2027, 0, 3 + day)),
  }))
  const chats = (destinations ?? []).filter(isChat)
  const destinationHint =
    destinations === null ? undefined
      : connected.length === 0 ? t('automations.noChatApp')
        : t('automations.chatMissing')

  return (
    <Dialog
      open
      width="md"
      title={t(job ? 'automations.editTitle' : 'automations.add')}
      dismissable={!saving}
      closeOnBackdropClick={false}
      onClose={() => askBeforeLosing(onClose)}
      actions={
        <>
          <Button disabled={saving} onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" type="submit" form={FORM_ID} busy={saving} disabled={!destinations}>{t(job ? 'common.save' : 'common.create')}</Button>
        </>
      }
    >
      <form ref={formRef} id={FORM_ID} noValidate onSubmit={save} className="space-y-5">
        <Field label={t('automations.what')} error={problem('message')}>
          <Textarea rows={3} value={form.message} placeholder={t('automations.whatPlaceholder')} onChange={(e) => set({ message: e.target.value })} />
        </Field>

        <div className="flex flex-wrap gap-x-4 gap-y-5">
          {part(t('automations.when'),
            <Select value={repeat} onChange={(e) => set({ repeat: e.target.value as Repeat })}>
              {keepsSchedule && (
                <option value="keep">{t('automations.keep', { value: describeSchedule(job.schedule, t, i18n.language) })}</option>
              )}
              {REPEATS.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
            </Select>)}
          {repeat === 'once' && part(t('automations.date'),
            <Input type="date" value={form.date} onChange={(e) => set({ date: e.target.value })} />, undefined, problem('date'))}
          {repeat === 'weekly' && part(t('automations.weekday'),
            <Select value={form.weekday} onChange={(e) => set({ weekday: Number(e.target.value) })}>
              {weekdays.map(({ day, name }) => <option key={day} value={day}>{name}</option>)}
            </Select>)}
          {repeat === 'monthly' && part(t('automations.monthDay'),
            <Select value={form.monthDay} onChange={(e) => set({ monthDay: Number(e.target.value) })}>
              {Array.from({ length: 31 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
            </Select>,
            form.monthDay > 28 ? t('automations.monthDayHint') : undefined)}
          {['once', 'daily', 'weekdays', 'weekly', 'monthly'].includes(repeat) && part(t('automations.time'),
            <Input type="time" value={form.time} onChange={(e) => set({ time: e.target.value })} />, undefined, problem('time'))}
          {(repeat === 'hours' || repeat === 'minutes') && part(t(`automations.${repeat}Between`),
            <Input
              type="number" min={1} step={1}
              value={Number.isNaN(form.every) ? '' : form.every}
              onChange={(e) => set({ every: e.target.valueAsNumber })}
            />, undefined, problem('time'))}
          {repeat === 'custom' && (
            <Field label={t('automations.customCode')} hint={t('automations.customHint', { example: '0 9 * * 1-5' })} error={problem('time')} className="basis-full">
              <Input spellCheck={false} value={form.expr} placeholder="0 9 * * 1-5" onChange={(e) => set({ expr: e.target.value })} />
            </Field>
          )}
        </div>

        <Field label={t('automations.sendTo')} hint={destinationHint} error={problem('destination')}>
          <Select value={destinations ? form.destination : ''} disabled={!destinations} onChange={(e) => set({ destination: e.target.value })}>
            <option value="" disabled>{t(destinations ? 'automations.choose' : 'automations.loadingChats')}</option>
            {form.destination === 'current' && <option value="current">{t('automations.keep', { value: currentPlace })}</option>}
            {destinations?.some((d) => d.value === 'owner') && <option value="owner">{t('automations.me')}</option>}
            {[...new Set(chats.map((chat) => chat.channelLabel))].map((channel) => (
              <optgroup key={channel} label={channel}>
                {chats.filter((chat) => chat.channelLabel === channel).map((chat) => (
                  <option key={chat.value} value={chat.value}>{chat.label}</option>
                ))}
              </optgroup>
            ))}
            <option value="here">{t('automations.here')}</option>
          </Select>
        </Field>

        {agents.length > 1 && (
          <Field label={t('agentRouting.agent')}>
            <Select value={agentId} onChange={(e) => set({ agentId: e.target.value })}>
              {agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
            </Select>
          </Field>
        )}

        <Field label={t('automations.name')}>
          <Input value={form.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>

        {!request && <OfflineNote />}
        <div ref={failureRef} className="empty:hidden">
          {failure && <Notice tone="bad" title={failure.title}>{failure.text}</Notice>}
        </div>
      </form>
    </Dialog>
  )
}
