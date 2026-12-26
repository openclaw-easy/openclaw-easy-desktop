import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConfigNotice } from '../../../shared/configNotices'
import { Button } from '../ui/button'
import { Notice } from '../ui/notice'

/** Shows what the app could not do, or changed, in the user's OpenClaw settings. */
export function ConfigNotices() {
  const { t } = useTranslation()
  const [notices, setNotices] = useState<ConfigNotice[]>([])

  useEffect(() => {
    void window.electronAPI?.getConfigNotices?.().then(setNotices).catch(() => {})
    return window.electronAPI?.onConfigNotices?.(setNotices)
  }, [])

  return (
    <>
      {notices.map((notice) => (
        <Notice
          key={notice.id}
          tone="warn"
          inline
          actions={<Button size="sm" onClick={() => void window.electronAPI?.dismissConfigNotice?.(notice.id)}>{t('configNotices.dismiss')}</Button>}
        >
          {t(`configNotices.${notice.id}`, notice.params)}
        </Notice>
      ))}
    </>
  )
}
