import { useCallback, useEffect, useState } from 'react'
import { Bot, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useToast } from '../../../contexts/ToastContext'
import { useGatewayRequest } from '../../../gateway/app-gateway'
import { errorMessage } from '../../../gateway/gateway-client'
import { canDeleteAgent, deleteAgent } from '../../../lib/agents'
import { modelName } from '../../../lib/modelChoices'
import { Button, IconButton } from '../../ui/button'
import { ConfirmDialog } from '../../ui/dialog'
import { Badge, Notice } from '../../ui/notice'
import { Page, Row, Rows } from '../../ui/page'
import { Loading } from '../../ui/states'
import { OfflineNote } from '../OfflineNote'
import { AgentDialog, type Agent } from './AgentDialog'
import { AgentRoutingSection } from './AgentRoutingSection'

export function AgentsSection({ onChooseAI }: { onChooseAI: () => void }) {
  const { t } = useTranslation()
  const { addToast } = useToast()
  const request = useGatewayRequest()
  const [agents, setAgents] = useState<Agent[] | null>(null)
  const [failed, setFailed] = useState(false)
  /** `new` for one that does not exist yet. */
  const [editing, setEditing] = useState<Agent | 'new' | null>(null)
  const [removing, setRemoving] = useState<Agent | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const listed = await window.electronAPI.listAgents()
      setAgents(Array.isArray(listed) ? listed : [])
      setFailed(false)
    } catch (error) {
      console.error('Failed to load agents:', error)
      setFailed(true)
    }
  }, [])
  useEffect(() => void load(), [load])

  const remove = async () => {
    if (!request || !removing) return
    setBusy(true)
    try {
      await deleteAgent(request, removing.id)
      await load()
      setRemoving(null)
    } catch (error) {
      addToast(t('agents.deleteFailed', { error: errorMessage(error) }), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Page
      title={t('nav.agents')}
      subtitle={t('agents.subtitle')}
      actions={<Button variant="primary" icon={Plus} disabled={!request || !agents} onClick={() => setEditing('new')}>{t('agents.new')}</Button>}
    >
      {!request && <OfflineNote>{t('agents.needAssistant')}</OfflineNote>}
      {failed && (
        <Notice tone="bad" inline actions={<Button size="sm" onClick={load}>{t('common.tryAgain')}</Button>}>{t('agents.loadFailed')}</Notice>
      )}
      {!agents && !failed && <Loading />}

      {agents && agents.length > 0 && (
        <Rows>
          {agents.map((agent) => (
            <Row
              key={agent.id}
              icon={Bot}
              title={agent.name}
              badge={agent.id === 'main' && agents.length > 1 && <Badge>{t('channelStatus.mainAgent')}</Badge>}
              text={agent.usesUsualModel ? t('chat.usualModel', { model: modelName(agent.model) }) : modelName(agent.model)}
              actions={
                <>
                  <Button size="sm" aria-label={`${t('common.change')}: ${agent.name}`} onClick={() => setEditing(agent)}>{t('common.change')}</Button>
                  {/* Keeps the buttons of all rows below each other. */}
                  {agents.length > 1 && (
                    <span className="w-8">
                      {request && canDeleteAgent(agent, agents) && (
                        <IconButton danger icon={Trash2} label={`${t('common.delete')}: ${agent.name}`} tooltip={t('common.delete')} onClick={() => setRemoving(agent)} />
                      )}
                    </span>
                  )}
                </>
              }
            />
          ))}
        </Rows>
      )}

      {agents && <AgentRoutingSection agents={agents} />}

      {editing && (
        <AgentDialog
          agent={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onChooseAI={onChooseAI}
          onCreated={load}
          onSaved={() => {
            setEditing(null)
            addToast(t('agents.saved'), 'success', 4000)
            void load()
          }}
        />
      )}

      {removing && (
        <ConfirmDialog
          open
          title={t('agents.deleteTitle', { name: removing.name })}
          text={t('agents.deleteText')}
          confirm={t('common.delete')}
          busy={busy}
          onConfirm={() => void remove()}
          onClose={() => setRemoving(null)}
        />
      )}
    </Page>
  )
}
