import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgentChoice } from '../../../hooks/useAgentChoice'
import { useGatewayRequest } from '../../../gateway/app-gateway'
import { Segmented } from '../../ui/choice'
import { Page } from '../../ui/page'
import { AgentSelect } from '../AgentSelect'
import { OfflineNote } from '../OfflineNote'
import { DiscoverSkills } from '../skills/DiscoverSkills'
import { InstalledSkills } from '../skills/InstalledSkills'
import { LearnedSkills } from '../skills/LearnedSkills'

const TABS = ['installed', 'learned', 'discover'] as const

interface SkillsSectionProps {
  /** The skill the user wants to look at, for one assistant. */
  wanted: { ref: string; agentId: string } | null
  onWantedSeen: () => void
}

export function SkillsSection({ wanted, onWantedSeen }: SkillsSectionProps) {
  const { t } = useTranslation()
  const request = useGatewayRequest()
  const { agents, agentId, setAgentId } = useAgentChoice(wanted?.agentId)
  const [tab, setTab] = useState<(typeof TABS)[number]>(wanted ? 'discover' : 'installed')

  return (
    <Page
      title={t('nav.skills')}
      subtitle={t('skills.subtitle')}
      actions={<AgentSelect agents={agents} value={agentId} onChange={setAgentId} />}
    >
      {!request ? (
        <OfflineNote />
      ) : (
        <>
          <Segmented
            as="tabs"
            label={t('nav.skills')}
            value={tab}
            options={TABS.map((name) => ({ value: name, label: t(`skills.tab_${name}`) }))}
            onChange={setTab}
          />
          {tab === 'installed' && <InstalledSkills key={agentId} request={request} agentId={agentId} />}
          {tab === 'learned' && <LearnedSkills key={agentId} request={request} agentId={agentId} />}
          {tab === 'discover' && (
            <DiscoverSkills key={agentId} request={request} agentId={agentId} wanted={wanted?.ref} onWantedSeen={onWantedSeen} />
          )}
        </>
      )}
    </Page>
  )
}
