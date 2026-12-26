import { useEffect, useState } from 'react'

/** The assistants to choose from and the chosen one, starting with `first`. */
export function useAgentChoice(first = 'main') {
  const [agents, setAgents] = useState<Array<{ id: string; name: string }>>([])
  const [agentId, setAgentId] = useState(first)

  useEffect(() => {
    let cancelled = false
    window.electronAPI?.listAgents?.()
      .then((list) => {
        if (cancelled || !Array.isArray(list) || list.length === 0) return
        const found = list.map((a) => ({ id: String(a.id), name: String(a.name || a.id) }))
        setAgents(found)
        setAgentId((current) => (found.some((a) => a.id === current) ? current : found[0].id))
      })
      .catch((error) => console.warn('[useAgentChoice] Could not list assistants:', error))
    return () => { cancelled = true }
  }, [])

  return { agents, agentId, setAgentId }
}
