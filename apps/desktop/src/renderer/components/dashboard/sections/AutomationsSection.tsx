import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Clock, Lightbulb, Loader2, Pencil, Play, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useToast } from '../../../contexts/ToastContext'
import { useAgentChoice } from '../../../hooks/useAgentChoice'
import {
  automationHealth,
  describeInstruction,
  describeSchedule,
  formatDateTime,
  isProactiveCheck,
  loadKnownChats,
  resultHealth,
  suggestionFor,
  type Automation,
  type AutomationResult,
  type Health,
} from '../../../lib/automations'
import { gateway, useGatewayRequest } from '../../../gateway/app-gateway'
import { errorMessage } from '../../../gateway/gateway-client'
import { chatAppName } from '../../../lib/chatAppName'
import { sentences } from '../../../lib/sentences'
import { Button, IconButton, TextButton } from '../../ui/button'
import { Switch } from '../../ui/choice'
import { ConfirmDialog } from '../../ui/dialog'
import { Badge, Notice, Status } from '../../ui/notice'
import { Page, Row, Rows, Section } from '../../ui/page'
import { Empty, Loading } from '../../ui/states'
import { OfflineNote } from '../OfflineNote'
import { AutomationDialog } from './AutomationDialog'

const EXAMPLES = ['example1', 'example2', 'example3', 'example4', 'example5']

const HEALTH = {
  running: { label: 'automations.healthRunning', tone: 'info' },
  ok: { label: 'automations.healthOk', tone: 'ok' },
  failed: { label: 'automations.healthFailed', tone: 'bad' },
  undelivered: { label: 'automations.healthUndelivered', tone: 'bad' },
  skipped: { label: 'automations.healthSkipped', tone: 'off' },
  stopped: { label: 'automations.healthStopped', tone: 'bad' },
} as const

function HealthStatus({ kind }: { kind: Health['kind'] }) {
  const { t } = useTranslation()
  if (kind === 'new') return null
  return <Status tone={HEALTH[kind].tone} busy={kind === 'running'}>{t(HEALTH[kind].label)}</Status>
}

export function AutomationsSection({ onAskInChat }: { onAskInChat: (text: string) => void }) {
  const { t, i18n } = useTranslation()
  const { addToast } = useToast()
  const request = useGatewayRequest()
  const { agents, agentId } = useAgentChoice()
  const [jobs, setJobs] = useState<Automation[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [chats, setChats] = useState<any[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [results, setResults] = useState<AutomationResult[] | string | null>(null)
  const [editing, setEditing] = useState<Automation | 'new' | null>(null)
  const [deleting, setDeleting] = useState<Automation | null>(null)
  const expandedRef = useRef<string | null>(null)
  expandedRef.current = expanded

  const load = useCallback(async () => {
    if (!request) return
    try {
      const page = await request('cron.list', { includeDisabled: true, includeDeliveryPreviews: false, limit: 200 })
      setJobs(page?.jobs ?? [])
      setError(null)
    } catch (reason) {
      setError(errorMessage(reason))
    }
  }, [request])

  const loadResults = useCallback(async (id: string) => {
    if (!request) return
    let next: AutomationResult[] | string
    try {
      next = (await request('cron.runs', { id, limit: 10, sortDir: 'desc' }))?.entries ?? []
    } catch (reason) {
      next = errorMessage(reason)
    }
    if (expandedRef.current === id) setResults(next)
  }, [request])

  useEffect(() => {
    if (!request) {
      setJobs(null)
      setExpanded(null)
      return
    }
    void load()
    let timer: ReturnType<typeof setTimeout> | undefined
    const detach = gateway.on('cron', () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        void load()
        if (expandedRef.current) void loadResults(expandedRef.current)
      }, 300)
    })
    return () => {
      clearTimeout(timer)
      detach()
    }
  }, [request, load, loadResults])

  useEffect(() => {
    if (!request) return
    loadKnownChats(request, agentId).then(setChats, () => setChats([]))
  }, [request, agentId])

  const title = (job: Automation) => (isProactiveCheck(job) ? t('automations.proactive') : job.displayName || job.name)

  const place = (job: Automation): string => {
    const { delivery } = job
    if (delivery?.mode === 'none') return t('automations.placeHere')
    if (delivery?.mode === 'webhook') return t('automations.placeWeb')
    if (delivery?.target === 'owner') return t('automations.placeMe')
    if (delivery?.to) {
      const known = chats.find((chat) => chat.channel === delivery.channel && chat.target === delivery.to)
      return [delivery.channel && chatAppName(t, delivery.channel), known?.label || delivery.to].filter(Boolean).join(', ')
    }
    return t(job.sessionKey || job.sessionTarget !== 'isolated' ? 'automations.placeOrigin' : 'automations.placeNone')
  }

  const change = async (job: Automation, action: (gateway: NonNullable<typeof request>) => Promise<unknown>) => {
    if (!request) return
    setBusy(job.id)
    try {
      await action(request)
      await load()
    } catch (reason) {
      addToast(`${t('automations.changeFailed', { name: title(job) })}: ${errorMessage(reason)}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  const runNow = (job: Automation) =>
    change(job, async (gateway) => {
      const result = await gateway('cron.run', { id: job.id, mode: 'force' })
      const started = result?.enqueued === true || result?.ran === true
      addToast(t(started ? 'automations.started' : 'automations.notStarted', { name: title(job) }), started ? 'info' : 'error')
    })

  const toggle = (id: string) => {
    const next = expanded === id ? null : id
    expandedRef.current = next
    setExpanded(next)
    setResults(null)
    if (next) void loadResults(next)
  }

  const instructions = (job: Automation, message: string) =>
    change(job, (gateway) => gateway('cron.update', {
      id: job.id,
      expectedConfigRevision: job.configRevision,
      patch: { payload: { kind: 'agentTurn', message } },
    }))

  const row = (job: Automation) => {
    const health = automationHealth(job)
    const open = expanded === job.id
    const builtIn = isProactiveCheck(job)
    const manageable = job.canManage !== false
    const suggestion = suggestionFor(job)
    return (
      <Row
        key={job.id}
        icon={Clock}
        title={title(job)}
        badge={
          <>
            {agents.length > 1 && job.agentId && <Badge>{agents.find((agent) => agent.id === job.agentId)?.name ?? job.agentId}</Badge>}
            <HealthStatus kind={health.kind} />
          </>
        }
        text={
          <>
            <p className={open || builtIn ? 'whitespace-pre-wrap break-words text-body' : 'line-clamp-1 text-body'}>
              {builtIn ? t('automations.proactiveDesc') : describeInstruction(job.payload)}
            </p>
            <p className="mt-0.5 flex flex-wrap gap-x-4">
              <span>{describeSchedule(job.schedule, t, i18n.language)}</span>
              {job.enabled && job.state.nextRunAtMs && job.schedule.kind !== 'at' && (
                <span>{t('automations.next', { time: formatDateTime(job.state.nextRunAtMs, i18n.language) })}</span>
              )}
              {!job.enabled && job.state.oneShotEnded && <span>{t('automations.done')}</span>}
            </p>
            {suggestion && !open && (
              <TextButton className="mt-1.5 inline-flex items-center gap-1.5" onClick={() => toggle(job.id)}>
                <Lightbulb aria-hidden className="h-4 w-4" />
                {t('automations.suggestion')}
              </TextButton>
            )}
          </>
        }
        actions={
          <>
            {busy === job.id && <Loader2 aria-hidden className="h-4 w-4 animate-spin text-soft" />}
            {manageable && (
              <Switch
                checked={job.enabled}
                label={title(job)}
                disabled={busy === job.id}
                onChange={(enabled) => void change(job, (gateway) => gateway('cron.update', { id: job.id, patch: { enabled } }))}
              />
            )}
            <IconButton
              icon={open ? ChevronUp : ChevronDown}
              label={`${t('automations.details')}: ${title(job)}`}
              tooltip={t('automations.details')}
              aria-expanded={open}
              onClick={() => toggle(job.id)}
            />
          </>
        }
      >
        {open && details(job, health, suggestion)}
      </Row>
    )
  }

  const details = (job: Automation, health: Health, suggestion: ReturnType<typeof suggestionFor>) => {
    const builtIn = isProactiveCheck(job)
    const ours = job.payload.kind === 'agentTurn' && !builtIn
    const listed = Array.isArray(results) && results.some((result) => resultHealth(result).detail === health.detail)
    const named = (label: string) => `${label}: ${title(job)}`
    return (
      <div className="ml-[34px] mt-3.5 space-y-4 border-t pt-4 text-sm">
        {suggestion && (
          <Notice
            tone="info"
            role="none"
            title={t('automations.suggestion')}
            actions={<Button size="sm" disabled={busy === job.id} onClick={() => void instructions(job, suggestion.message)}>{t('automations.useSuggestion')}</Button>}
          >
            <p>{suggestion.reason}</p>
            <p className="mt-2 text-soft">{t('automations.suggestionText')}</p>
            <p className="max-h-60 overflow-y-auto break-words">{suggestion.message}</p>
          </Notice>
        )}
        {results !== null && !listed && health.detail && <p className="whitespace-pre-wrap break-words text-ink">{health.detail}</p>}
        <p>{t('automations.goesTo', { place: place(job) })}</p>
        {!ours && !builtIn && <p className="text-soft">{t('automations.otherKind')}</p>}
        {job.canManage !== false && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon={Play} disabled={busy === job.id} aria-label={named(t('automations.runNow'))} onClick={() => void runNow(job)}>{t('automations.runNow')}</Button>
            {ours && <Button size="sm" icon={Pencil} disabled={busy === job.id} aria-label={named(t('common.change'))} onClick={() => setEditing(job)}>{t('common.change')}</Button>}
            {!builtIn && <Button size="sm" variant="quietDanger" icon={Trash2} disabled={busy === job.id} aria-label={named(t('common.delete'))} onClick={() => setDeleting(job)}>{t('common.delete')}</Button>}
          </div>
        )}
        <div>
          <h3 className="mb-2 font-sans text-sm font-semibold">{t('automations.lastResults')}</h3>
          {results === null ? (
            <Loading className="justify-start py-0" />
          ) : typeof results === 'string' ? (
            <Notice tone="bad" title={t('automations.resultsFailed')}>{results}</Notice>
          ) : results.length === 0 ? (
            <p className="text-soft">{t('automations.noResults')}</p>
          ) : (
            <ul className="divide-y rounded-ctl border">
              {results.map((result, index) => {
                const outcome = resultHealth(result)
                const when = result.runAtMs ?? result.ts
                return (
                  <li key={index} className="px-3.5 py-2.5">
                    <p className="flex flex-wrap justify-between gap-x-3 text-soft">
                      {when ? formatDateTime(when, i18n.language) : ''}
                      <HealthStatus kind={outcome.kind} />
                    </p>
                    {outcome.detail && <p className="mt-1 whitespace-pre-wrap break-words text-ink">{outcome.detail}</p>}
                    {result.summary && <p className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap break-words">{result.summary}</p>}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    )
  }

  const examples = (
    <Section title={t('automations.askTitle')} text={t('automations.askHint')}>
      <div className="flex flex-wrap gap-2">
        {EXAMPLES.map((key) => (
          <Button key={key} size="sm" className="h-auto min-h-8 whitespace-normal py-1.5 text-left font-normal" onClick={() => onAskInChat(t(`automations.${key}`))}>
            {t(`automations.${key}`)}
          </Button>
        ))}
      </div>
    </Section>
  )

  return (
    <Page
      title={t('nav.automations')}
      subtitle={t('automations.subtitle')}
      actions={
        request && (
          <>
            <IconButton icon={RefreshCw} label={t('common.refresh')} onClick={load} />
            <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>{t('automations.add')}</Button>
          </>
        )
      }
    >
      {!request ? (
        <OfflineNote>{t('automations.offline')}</OfflineNote>
      ) : (
        <>
          {error && (
            <Notice tone="bad" title={t('automations.loadFailed')} actions={<Button size="sm" onClick={load}>{t('common.tryAgain')}</Button>}>{error}</Notice>
          )}
          {jobs === null && !error && <Loading />}
          {jobs?.length === 0 && <Empty title={t('automations.none')} text={t('automations.noneDesc')} />}
          {jobs && jobs.length > 0 && <Rows>{jobs.map(row)}</Rows>}
        </>
      )}
      {examples}
      <p className="max-w-[75ch] text-sm text-soft">{sentences(i18n.language, t('automations.awakeHint'), t('automations.reviewHint'))}</p>

      {editing && (
        <AutomationDialog
          request={request}
          job={editing === 'new' ? null : editing}
          currentPlace={editing === 'new' ? '' : place(editing)}
          agents={agents}
          defaultAgentId={agentId}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            void load()
          }}
        />
      )}

      {deleting && (
        <ConfirmDialog
          open
          title={t('automations.deleteTitle', { name: title(deleting) })}
          text={t('automations.deleteDesc')}
          confirm={t('common.delete')}
          busy={busy === deleting.id}
          onConfirm={() => void change(deleting, (gateway) => gateway('cron.remove', { id: deleting.id })).then(() => setDeleting(null))}
          onClose={() => setDeleting(null)}
        />
      )}
    </Page>
  )
}
