import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { loadWebSearch, setUpDuckDuckGo, type WebSearch } from '../../../lib/webSearch'
import { useGatewayRequest } from '../../../gateway/app-gateway'
import { errorMessage } from '../../../gateway/gateway-client'
import { Button } from '../../ui/button'
import { Notice } from '../../ui/notice'

/** Says whether the "Search the web" switch can do anything. */
export function WebSearchStatus() {
  const { t } = useTranslation()
  const request = useGatewayRequest()
  const [search, setSearch] = useState<WebSearch>({ state: 'unknown' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!request) return
    try {
      setSearch(await loadWebSearch(request))
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [request])

  useEffect(() => {
    void load()
    // The Gateway needs a moment to notice that the switch was turned on.
    const later = setTimeout(load, 3000)
    return () => clearTimeout(later)
  }, [load])

  const setUp = async () => {
    setBusy(true)
    setError(null)
    try {
      await setUpDuckDuckGo(request!)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      await load()
      setBusy(false)
    }
  }

  if (!request || (search.state === 'unknown' && !error)) return null
  return (
    <div className="mt-2 space-y-2.5 text-sm">
      {search.state === 'works' && <p>{t('tools.searchThrough', { name: search.name })}</p>}
      {search.state === 'model' && <p>{t('tools.searchByModel')}</p>}
      {search.state === 'problem' && <Notice tone="bad">{t('tools.searchProblem', { name: search.name, reason: search.reason })}</Notice>}
      {search.state === 'missing' && (
        <Notice tone="warn" actions={<Button size="sm" busy={busy} onClick={setUp}>{t('tools.searchUseDuckDuckGo')}</Button>}>
          {t('tools.searchMissing')}
        </Notice>
      )}
      {error && <Notice tone="bad">{error}</Notice>}
    </div>
  )
}
