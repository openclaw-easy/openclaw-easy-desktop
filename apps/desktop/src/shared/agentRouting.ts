/** A rule in the config's `bindings`: which agent answers which messages. */
export interface AgentBinding {
  type?: 'route' | 'acp'
  agentId: string
  match: {
    channel: string
    /** `*` is every account of the channel; without it only the default account. */
    accountId?: string
    peer?: { kind: 'direct' | 'group' | 'channel'; id: string }
    /** Discord server. */
    guildId?: string
    /** Slack or Teams workspace. */
    teamId?: string
    /** Discord roles. */
    roles?: string[]
  }
}

export type AgentBindingResult =
  | { success: true }
  | {
      success: false
      error?: string
      /** Id of the agent that already answers these messages. */
      conflictWith?: string
    }

/** The messages a rule covers, in a form that can be compared. */
export function bindingScope({ match }: AgentBinding): string {
  const { channel, accountId, peer, guildId, teamId, roles } = match
  return JSON.stringify([channel, accountId?.trim() || 'default', peer?.kind, peer?.id, guildId, teamId, [...(roles ?? [])].sort()])
}
