import { useTranslation } from 'react-i18next'
import { Select } from '../ui/field'

interface AgentSelectProps {
  agents: Array<{ id: string; name: string }>
  value: string
  onChange: (id: string) => void
}

/** Shown only when there is a choice. */
export function AgentSelect({ agents, value, onChange }: AgentSelectProps) {
  const { t } = useTranslation()
  if (agents.length < 2) return null
  return (
    <Select aria-label={t('agentRouting.agent')} className="max-w-[220px]" value={value} onChange={(event) => onChange(event.target.value)}>
      {agents.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
    </Select>
  )
}
