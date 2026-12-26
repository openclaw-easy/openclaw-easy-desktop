import { useCallback, useEffect, useRef, useState } from 'react'
import { Download, ExternalLink } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useToast } from '../../../contexts/ToastContext'
import { checkSkill, findSkill, installSkill, searchSkills, type SafetyCheck, type SkillOffer } from '../../../lib/skills'
import type { GatewayRequest } from '../../../stores/gatewayStore'
import { errorMessage } from '../../../gateway/gateway-client'
import { Button, IconButton } from '../../ui/button'
import { Dialog } from '../../ui/dialog'
import { SearchInput } from '../../ui/field'
import { Notice, Status } from '../../ui/notice'
import { Loading } from '../../ui/states'

/** Anything but a clean result is a reason to be careful; a blocked skill cannot be installed. */
const SAFETY_TONES = { clean: 'ok', warning: 'warn', blocked: 'bad', unknown: 'warn' } as const

interface DiscoverSkillsProps {
  request: GatewayRequest
  agentId: string
  /** Ask about this skill right away. */
  wanted?: string
  onWantedSeen: () => void
}

export function DiscoverSkills({ request, agentId, wanted, onWantedSeen }: DiscoverSkillsProps) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [page, setPage] = useState<{ offers: SkillOffer[]; next?: string }>({ offers: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  /** The suggested skill, when ClawHub does not have it. */
  const [missing, setMissing] = useState<string | null>(null)
  const [chosen, setChosen] = useState<SkillOffer | null>(null)
  const [installed, setInstalled] = useState<string[]>([])
  const latest = useRef(0)

  const search = useCallback(async (text: string, cursor?: string) => {
    const turn = ++latest.current
    setLoading(true)
    setError(null)
    try {
      const found = await searchSkills(request, text, cursor)
      if (turn !== latest.current) return
      setPage((page) => ({ next: found.next, offers: cursor ? [...page.offers, ...found.offers] : found.offers }))
    } catch (err) {
      if (turn === latest.current) setError(errorMessage(err))
    } finally {
      if (turn === latest.current) setLoading(false)
    }
  }, [request])

  useEffect(() => void search(''), [search])

  useEffect(() => {
    if (!wanted) return
    onWantedSeen()
    findSkill(request, wanted).then(
      (offer) => (offer ? setChosen(offer) : setMissing(wanted)),
      (err) => setError(errorMessage(err)),
    )
  }, [request, wanted])

  return (
    <>
      <form
        role="search"
        className="flex gap-2.5"
        onSubmit={(event) => {
          event.preventDefault()
          void search(query)
        }}
      >
        <SearchInput className="flex-1" value={query} placeholder={t('skills.searchRegistry')} onChange={(event) => setQuery(event.target.value)} />
        <Button type="submit">{t('common.search')}</Button>
      </form>

      {missing && <Notice tone="warn" onClose={() => setMissing(null)}>{t('skills.notFound', { name: missing })}</Notice>}
      {error !== null && <Notice tone="bad" title={t('skills.errorSearch')}>{error}</Notice>}
      {!loading && error === null && page.offers.length === 0 && <p className="text-sm">{t('skills.noRegistrySkills')}</p>}

      {page.offers.length > 0 && (
        <ul className="grid gap-3 md:grid-cols-2">
          {page.offers.map((offer) => (
            <li key={offer.installRef} className="flex flex-col rounded-card border bg-card p-4">
              <h2 className="font-sans text-base font-semibold">{offer.name}</h2>
              <Publisher offer={offer} />
              <p className="mb-3.5 mt-2 line-clamp-3 flex-1 text-sm">{offer.summary}</p>
              <div className="flex min-h-8 items-center gap-2">
                {installed.includes(offer.installRef) ? (
                  <Status tone="ok">{t('skills.installed')}</Status>
                ) : (
                  <Button size="sm" icon={Download} aria-label={`${t('skills.install')}: ${offer.name}`} onClick={() => setChosen(offer)}>{t('skills.install')}</Button>
                )}
                {offer.url && (
                  <IconButton icon={ExternalLink} label={`${t('skills.view')}: ${offer.name}`} tooltip={t('skills.view')} onClick={() => window.electronAPI.openExternal(offer.url!)} />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {loading && <Loading />}
      {!loading && page.next && (
        <div className="text-center">
          <Button onClick={() => search('', page.next)}>{t('skills.loadMore')}</Button>
        </div>
      )}

      {chosen && (
        <InstallDialog
          request={request}
          agentId={agentId}
          offer={chosen}
          onClose={() => setChosen(null)}
          onInstalled={() => setInstalled((refs) => [...refs, chosen.installRef])}
        />
      )}
    </>
  )
}

function Publisher({ offer }: { offer: SkillOffer }) {
  const { t } = useTranslation()
  return (
    <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-soft">
      {offer.publisher ? t('skills.byPublisher', { name: offer.publisher }) : t('skills.unknownPublisher')}
      {offer.official && <Status tone="ok">{t('skills.official')}</Status>}
      {!offer.scanned && <Status tone="warn">{t('skills.notScanned')}</Status>}
    </p>
  )
}

interface InstallDialogProps {
  request: GatewayRequest
  agentId: string
  offer: SkillOffer
  onClose: () => void
  onInstalled: () => void
}

function InstallDialog({ request, agentId, offer, onClose, onInstalled }: InstallDialogProps) {
  const { t } = useTranslation()
  const { addToast } = useToast()
  const [safety, setSafety] = useState<SafetyCheck | null>(null)
  const [installing, setInstalling] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    checkSkill(request, offer)
      .catch((): SafetyCheck => 'unknown')
      .then((result) => { if (!cancelled) setSafety(result) })
    return () => { cancelled = true }
  }, [request, offer])

  const install = async () => {
    setInstalling(true)
    setError(null)
    try {
      await installSkill(request, agentId, offer)
      addToast(t('skills.installedToast', { name: offer.name }), 'success', 5000)
      onInstalled()
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setInstalling(false)
    }
  }

  return (
    <Dialog
      open
      title={t('skills.installTitle', { name: offer.name })}
      text={<Publisher offer={offer} />}
      dismissable={!installing}
      onClose={onClose}
      actions={
        <>
          <Button disabled={installing} onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" busy={installing} disabled={!safety || safety === 'blocked'} onClick={install}>
            {t(installing ? 'common.installing' : 'skills.install')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="line-clamp-4 text-ink">{offer.summary}</p>
        <Notice tone={safety ? SAFETY_TONES[safety] : 'info'} busy={!safety} actions={offer.url && <Button size="sm" icon={ExternalLink} onClick={() => window.electronAPI.openExternal(offer.url!)}>{t('skills.view')}</Button>}>
          {t(`skills.safety_${safety ?? 'checking'}`)}
        </Notice>
        <p>{t('skills.installWarning')}</p>
        {error !== null && <Notice tone="bad" title={t('skills.installFailed')}>{error}</Notice>}
      </div>
    </Dialog>
  )
}
