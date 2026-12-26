import { useTranslation } from 'react-i18next'
import { Button } from '../ui/button'
import { Notice } from '../ui/notice'

interface FileConflictNoticeProps {
  onLoadNewest: () => void
  onKeepMine: () => void
  className?: string
}

export function FileConflictNotice({ onLoadNewest, onKeepMine, className }: FileConflictNoticeProps) {
  const { t } = useTranslation()
  return (
    <Notice
      tone="warn"
      role="alert"
      className={className}
      actions={
        <>
          <Button size="sm" onClick={onLoadNewest}>{t('workspace.conflictLoad')}</Button>
          <Button size="sm" onClick={onKeepMine}>{t('workspace.conflictKeep')}</Button>
        </>
      }
    >
      {t('workspace.conflict')}
    </Notice>
  )
}
