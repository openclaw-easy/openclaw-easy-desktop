import { useTranslation } from 'react-i18next'
import type { UpdatePhase } from '../../hooks/useAppUpdater'
import { Button } from '../ui/button'
import { Notice } from '../ui/notice'

interface UpdateBannerProps {
  latestVersion: string
  releaseDate: string
  phase: UpdatePhase
  percent: number
  error: string | null
  onDownload: () => void
  onInstall: () => void
  onDismiss: () => void
}

/** Nothing downloads or installs without a click here. */
export function UpdateBanner({ latestVersion, releaseDate, phase, percent, error, onDownload, onInstall, onDismiss }: UpdateBannerProps) {
  const { t, i18n } = useTranslation()
  const released = new Date(releaseDate)
  const date = Number.isNaN(released.getTime())
    ? releaseDate
    : released.toLocaleDateString(i18n.language, { year: 'numeric', month: 'short', day: 'numeric' })
  const working = phase === 'downloading' || phase === 'installing'

  return (
    <Notice
      tone={phase === 'error' ? 'bad' : 'info'}
      busy={working}
      inline
      title={t('updateBanner.available', { version: latestVersion })}
      actions={
        phase !== 'installing' && (
          <>
            <Button size="sm" variant="quiet" onClick={onDismiss}>{t('updateBanner.later')}</Button>
            {phase === 'downloaded' ? (
              <Button size="sm" onClick={onInstall}>{t('updateBanner.restartToInstall')}</Button>
            ) : (
              !working && <Button size="sm" onClick={onDownload}>{t(phase === 'error' ? 'common.tryAgain' : 'settings.download')}</Button>
            )}
          </>
        )
      }
    >
      {phase === 'downloading' ? t('updateBanner.downloading', { percent })
        : phase === 'installing' ? t('updateBanner.installing')
        : phase === 'error' ? t('updateBanner.failed', { message: error ?? '' })
        : t('updateBanner.released', { date })}
    </Notice>
  )
}
