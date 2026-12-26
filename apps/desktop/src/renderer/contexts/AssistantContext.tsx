import { createContext, useContext } from 'react'
import type { AppStatus } from '../hooks/useAppBridge'

interface Assistant {
  status: AppStatus
  start: () => Promise<void>
  openDoctor: () => void
}

/** For parts deep inside a page that say the assistant is not running. */
export const AssistantContext = createContext<Assistant | null>(null)

export function useAssistant(): Assistant {
  const assistant = useContext(AssistantContext)
  if (!assistant) throw new Error('useAssistant must be used within <AssistantContext.Provider>')
  return assistant
}
