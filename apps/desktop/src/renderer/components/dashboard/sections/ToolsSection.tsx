import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast } from '../../../contexts/ToastContext'
import { readToolLimit, readToolSwitches, type ToolSwitch, type ToolSwitches } from '../../../../shared/toolSettings'
import { Button } from '../../ui/button'
import { Switch } from '../../ui/choice'
import { Notice } from '../../ui/notice'
import { Page, Row, Rows, Section } from '../../ui/page'
import { Loading } from '../../ui/states'
import { CommandPermissionCard } from './CommandPermissionCard'
import { DevicePermissions } from './DevicePermissions'
import { WebSearchStatus } from './WebSearchStatus'

export function ToolsSection() {
  const { t } = useTranslation()
  const { addToast } = useToast()
  const [error, setError] = useState<string | null>(null)
  const [switches, setSwitches] = useState<ToolSwitches | null>(null)
  const [toolLimit, setToolLimit] = useState<ReturnType<typeof readToolLimit>>(null)
  const [saving, setSaving] = useState(false)

  const load = async () => {
    try {
      const result = await window.electronAPI.getOpenClawConfig()
      if (!result?.success) throw new Error(result?.error?.includes('ENOENT') ? t('tools.notSetUp') : result?.error)
      setSwitches(readToolSwitches(result.config))
      setToolLimit(readToolLimit(result.config))
      setError(null)
    } catch (caught) {
      console.error('[ToolsSection] Failed to load config:', caught)
      setError((caught instanceof Error && caught.message) || t('common.unknown'))
    }
  }

  useEffect(() => void load(), [])

  const save = async (change: () => Promise<{ success: boolean; error?: string }>) => {
    setSaving(true)
    try {
      const result = await change()
      if (!result.success) addToast(result.error || t('common.error'), 'error')
      await load()
    } finally {
      setSaving(false)
    }
  }

  if (error) {
    return (
      <Page title={t('nav.permissions')} subtitle={t('tools.subtitle')}>
        <Notice tone="bad" title={t('tools.failedToLoad')} actions={<Button size="sm" onClick={load}>{t('common.tryAgain')}</Button>}>
          {error}
        </Notice>
      </Page>
    )
  }
  if (!switches) return <Loading className="h-full" />

  const row = (name: ToolSwitch, label: string, children?: ReactNode) => (
    <Row
      title={t(`tools.${label}`)}
      text={t(`tools.${label}Desc`)}
      actions={
        <Switch
          checked={switches[name]}
          label={t(`tools.${label}`)}
          disabled={saving}
          onChange={(on) => save(() => window.electronAPI.setToolSwitch(name, on))}
        />
      }
    >
      {children}
    </Row>
  )

  return (
    <Page title={t('nav.permissions')} subtitle={t('tools.subtitle')}>
      {toolLimit && (
        <Notice
          tone="warn"
          inline
          actions={<Button size="sm" disabled={saving} onClick={() => save(() => window.electronAPI.allowAllTools())}>{t('tools.allowAllTools')}</Button>}
        >
          {t(toolLimit === 'answersOnly' ? 'tools.limitedAnswersOnly' : 'tools.limitedSome')}
        </Notice>
      )}

      <CommandPermissionCard key={toolLimit} />

      <Section title={t('tools.internetAccess')}>
        <Rows>
          {row('webSearch', 'searchTheWeb', switches.webSearch && <WebSearchStatus />)}
          {row('webFetch', 'readWebPages')}
          {row('links', 'understandLinks')}
        </Rows>
      </Section>

      <Section title={t('tools.seeAndHear')} text={t('tools.seeAndHearDesc')}>
        <Rows>
          {row('image', 'photosImages')}
          {row('audio', 'voiceMessagesAudio')}
          {row('video', 'videos')}
        </Rows>
      </Section>

      <DevicePermissions />
    </Page>
  )
}
