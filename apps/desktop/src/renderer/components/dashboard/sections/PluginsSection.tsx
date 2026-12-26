import { useCallback, useEffect, useState } from 'react'
import { ArrowUpCircle, Download, ExternalLink, Loader2, Phone, Puzzle, RefreshCw, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  findPluginUpdates,
  installOfficialPlugin,
  loadPlugins,
  removePlugin,
  setPluginEnabled,
  updatePlugin,
  type PluginChange,
  type PluginRow,
  type Plugins,
} from '../../../lib/plugins'
import { gateway, useGatewayRequest } from '../../../gateway/app-gateway'
import { errorMessage } from '../../../gateway/gateway-client'
import { Button, IconButton } from '../../ui/button'
import { Switch } from '../../ui/choice'
import { ConfirmDialog } from '../../ui/dialog'
import { SearchInput } from '../../ui/field'
import { Badge, Notice, Status } from '../../ui/notice'
import { Page, Row, Rows } from '../../ui/page'
import { Loading } from '../../ui/states'
import { OfflineNote } from '../OfflineNote'

const VOICE_CALL_DOCS = 'https://docs.openclaw.ai/plugins/voice-call'

interface PluginsSectionProps {
  /** A plugin the assistant suggested; without an id when OpenClaw's own catalog does not have it. */
  wanted: { id?: string; name: string } | null
  onWantedSeen: () => void
  onOpenDashboard: () => void
}

export function PluginsSection({ wanted, onWantedSeen, onOpenDashboard }: PluginsSectionProps) {
  const { t } = useTranslation()
  const request = useGatewayRequest()
  const [plugins, setPlugins] = useState<Plugins | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null)
  const [filter, setFilter] = useState('')
  const [suggested] = useState(wanted)
  const [updates, setUpdates] = useState<string[]>([])
  const [removing, setRemoving] = useState<PluginRow | null>(null)
  const [needsRestart, setNeedsRestart] = useState(false)

  const load = useCallback(async () => {
    if (!request) return
    try {
      const loaded = await loadPlugins(request)
      setPlugins(loaded)
      setError(null)
      const version = gateway.state.getState().hello?.server.version
      if (version) setUpdates(await findPluginUpdates(request, loaded.installed, version))
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [request])

  useEffect(() => void load(), [load])
  useEffect(onWantedSeen, [])
  useEffect(() => {
    if (!request) setNeedsRestart(false)
  }, [request])

  const change = async (id: string, action: () => Promise<PluginChange>) => {
    setBusy(id)
    setFailed(null)
    try {
      if ((await action()).needsRestart) setNeedsRestart(true)
    } catch (err) {
      setFailed({ id, message: errorMessage(err) })
    } finally {
      await load()
      setBusy(null)
    }
  }

  const words = filter.trim().toLowerCase()
  const installed = plugins?.installed ?? []
  const has = (id?: string) => installed.some((plugin) => plugin.id === id)
  const offer = plugins?.official.find((plugin) => plugin.id === suggested?.id)
  const shown = installed.filter((plugin) => `${plugin.name} ${plugin.description}`.toLowerCase().includes(words))
  const failure = (id: string) =>
    failed?.id === id && <Notice tone="bad" className="mt-3">{t('common.failed', { message: failed.message })}</Notice>
  const installButton = (id: string, name: string, install: () => Promise<PluginChange>) => (
    <Button icon={Download} busy={busy === id} disabled={busy !== null} aria-label={`${t('plugins.install')}: ${name}`} onClick={() => change(id, install)}>
      {t(busy === id ? 'common.installing' : 'plugins.install')}
    </Button>
  )

  const row = (plugin: PluginRow) => (
    <Row
      key={plugin.id}
      icon={Puzzle}
      title={plugin.name}
      badge={
        <>
          {plugin.state === 'needs-setup' && <Status tone="warn">{t('plugins.needsConfig')}</Status>}
          {plugin.state === 'error' && <Status tone="bad">{t('common.error')}</Status>}
          {!plugin.builtIn && <Badge>{t('plugins.added')}</Badge>}
          {plugin.version && <span className="text-xs text-soft">{plugin.version}</span>}
        </>
      }
      text={plugin.description}
      actions={
        <>
          {busy === plugin.id && <Loader2 aria-hidden className="h-4 w-4 animate-spin text-soft" />}
          {updates.includes(plugin.id) && (
            <Button
              size="sm"
              icon={ArrowUpCircle}
              disabled={busy !== null}
              aria-label={`${t('plugins.update')}: ${plugin.name}`}
              onClick={() => change(plugin.id, () => updatePlugin(request!, plugin.id))}
            >
              {t('plugins.update')}
            </Button>
          )}
          {plugin.removable && (
            <IconButton
              danger
              icon={Trash2}
              label={`${t('plugins.remove')}: ${plugin.name}`}
              tooltip={t('plugins.remove')}
              disabled={busy !== null}
              onClick={() => setRemoving(plugin)}
            />
          )}
          <Switch
            checked={plugin.enabled}
            label={plugin.name}
            disabled={busy !== null}
            onChange={(enabled) => void change(plugin.id, () => setPluginEnabled(request!, plugin.id, enabled))}
          />
        </>
      }
    >
      {plugin.error && <p className="ml-[34px] mt-1.5 break-words text-sm text-ink">{plugin.error}</p>}
      {failure(plugin.id)}
    </Row>
  )

  return (
    <Page
      title={t('nav.plugins')}
      subtitle={t('plugins.subtitle')}
      actions={request && <IconButton icon={RefreshCw} label={t('common.refresh')} onClick={load} />}
    >
      {!request && <OfflineNote />}
      {request && error !== null && (
        <Notice tone="bad" title={t('plugins.loadFailed')} actions={<Button size="sm" onClick={load}>{t('common.tryAgain')}</Button>}>{error}</Notice>
      )}
      {request && !plugins && error === null && <Loading />}

      {request && plugins && (
        <>
          {needsRestart && <Notice tone="warn">{t('plugins.needsRestart')}</Notice>}

          {suggested && !has(suggested.id) && (
            <section className="rounded-card border border-edge bg-card p-5 text-sm">
              <p className="text-soft">{t('chat.offeredPlugin')}</p>
              <h2 className="mt-0.5 text-lg">{offer?.name ?? suggested.name}</h2>
              {offer && <p className="mt-1">{offer.description}</p>}
              <p className="mb-4 mt-2 max-w-[75ch]">{t(offer ? 'plugins.installWarning' : 'plugins.notOfficial')}</p>
              {offer ? (
                installButton(offer.id, offer.name, async () => {
                  const result = await installOfficialPlugin(request, offer.id)
                  setFilter(offer.name)
                  return result
                })
              ) : (
                <Button icon={ExternalLink} onClick={onOpenDashboard}>{t('home.dashboard')}</Button>
              )}
              {offer && failure(offer.id)}
            </section>
          )}

          {!has('voice-call') && offer?.id !== 'voice-call' && (
            <Rows>
              <Row
                icon={Phone}
                title={t('plugins.voiceCall')}
                text={t('plugins.voiceCallDesc')}
                actions={
                  <>
                    <Button variant="quiet" icon={ExternalLink} onClick={() => window.electronAPI.openExternal(VOICE_CALL_DOCS)}>{t('plugins.docs')}</Button>
                    {installButton('voice-call', t('plugins.voiceCall'), () => installOfficialPlugin(request, 'voice-call'))}
                  </>
                }
              >
                {failure('voice-call')}
              </Row>
            </Rows>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
            <SearchInput className="min-w-[220px] flex-1" value={filter} placeholder={t('plugins.searchPlugins')} onChange={(event) => setFilter(event.target.value)} />
            <span className="text-sm text-soft">
              {t('plugins.summary', { total: installed.length, enabled: installed.filter((plugin) => plugin.enabled).length })}
            </span>
          </div>
          {shown.length === 0 ? <p className="text-sm">{t('plugins.noPluginsMatch', { search: filter })}</p> : <Rows>{shown.map(row)}</Rows>}
        </>
      )}

      {request && removing && (
        <ConfirmDialog
          open
          title={t('plugins.removeTitle', { name: removing.name })}
          text={t(removing.connectsChatApp ? 'plugins.removeBodyChatApp' : 'plugins.removeBody')}
          confirm={t('plugins.remove')}
          busy={busy === removing.id}
          onConfirm={() => void change(removing.id, () => removePlugin(request, removing.id)).then(() => setRemoving(null))}
          onClose={() => setRemoving(null)}
        />
      )}
    </Page>
  )
}
