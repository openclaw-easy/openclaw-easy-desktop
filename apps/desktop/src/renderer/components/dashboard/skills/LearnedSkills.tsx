import { useCallback, useEffect, useState } from 'react'
import { GraduationCap, Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useToast } from '../../../contexts/ToastContext'
import {
  archiveLearnedSkill,
  loadLearnedSkills,
  restoreLearnedSkill,
  setLearning,
  type LearnedSkills as Learned,
} from '../../../lib/skills'
import type { GatewayRequest } from '../../../stores/gatewayStore'
import { errorMessage } from '../../../gateway/gateway-client'
import { Button } from '../../ui/button'
import { Switch } from '../../ui/choice'
import { Notice } from '../../ui/notice'
import { Row, Rows, Section } from '../../ui/page'
import { Empty, Loading } from '../../ui/states'

interface LearnedSkillsProps {
  request: GatewayRequest
  agentId: string
}

export function LearnedSkills({ request, agentId }: LearnedSkillsProps) {
  const { t } = useTranslation()
  const { addToast } = useToast()
  const [learned, setLearned] = useState<Learned | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** The name of the skill that is being changed, or empty for the setting. */
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setLearned(await loadLearnedSkills(request, agentId))
      setError(null)
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [request, agentId])

  useEffect(() => void load(), [load])

  const run = async (what: string, action: () => Promise<void>) => {
    setBusy(what)
    try {
      await action()
    } catch (err) {
      addToast(t('common.failed', { message: errorMessage(err) }), 'error')
    } finally {
      await load()
      setBusy(null)
    }
  }

  if (error !== null) {
    return <Notice tone="bad" title={t('skills.errorLoad')} actions={<Button size="sm" onClick={load}>{t('common.tryAgain')}</Button>}>{error}</Notice>
  }
  if (!learned) return <Loading />

  const row = (name: string, description: string | undefined, label: string, action: () => Promise<void>) => (
    <Row
      key={name}
      icon={GraduationCap}
      title={name}
      text={description}
      actions={<Button size="sm" busy={busy === name} disabled={busy !== null} aria-label={`${label}: ${name}`} onClick={() => void run(name, action)}>{label}</Button>}
    />
  )

  return (
    <>
      <Rows>
        <Row
          title={t('skills.learning')}
          text={<p className="max-w-[75ch]">{t('skills.learningDesc')}</p>}
          actions={
            <>
              {busy === '' && <Loader2 aria-hidden className="h-4 w-4 animate-spin text-soft" />}
              <Switch checked={learned.learning} label={t('skills.learning')} disabled={busy !== null} onChange={(on) => void run('', () => setLearning(request, on))} />
            </>
          }
        />
      </Rows>
      {learned.active.length > 0 ? (
        <Rows>{learned.active.map(({ name, description }) => row(name, description, t('skills.archive'), () => archiveLearnedSkill(request, agentId, name)))}</Rows>
      ) : (
        <Empty title={t('skills.nothingLearned')} text={learned.learning && t('skills.nothingLearnedText')} />
      )}
      {learned.archived.length > 0 && (
        <Section title={t('skills.archived')}>
          <Rows>{learned.archived.map((name) => row(name, undefined, t('skills.restore'), () => restoreLearnedSkill(request, agentId, name)))}</Rows>
        </Section>
      )}
    </>
  )
}
