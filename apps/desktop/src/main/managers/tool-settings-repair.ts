import { ensureCanonicalRoster, listAgents } from './agent-roster'

type Entry = Record<string, any>

function isEntry(value: unknown): value is Entry {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Written to each assistant when the app was started before signing in (2026-02 to 2026-12). */
const GENERATED_ALLOW = [
  'web_fetch', 'group:runtime', 'group:fs', 'group:sessions', 'group:ui',
  'group:automation', 'group:messaging', 'nodes', 'view_image', 'agents_list',
]

/** `tools.allow` keeps only what it names. The old presets used it as if it added tools. */
const PRESETS: ReadonlyArray<{ profile: string; allow: string[]; alsoAllow?: string[] }> = [
  { profile: 'coding', allow: ['group:web'] },
  { profile: 'full', allow: ['exec', 'group:web'] },
  { profile: 'messaging', allow: ['group:web', 'memory_search'], alsoAllow: ['group:web', 'memory_search'] },
]

function sameNames(value: unknown, names: readonly string[]): boolean {
  return Array.isArray(value) && value.length === names.length && names.every((name) => value.includes(name))
}

function isGeneratedAllow(allow: unknown): boolean {
  return Array.isArray(allow) && sameNames(allow.map((t) => (t === 'image' ? 'view_image' : t)), GENERATED_ALLOW)
}

/** The exec settings the old Tools page wrote for "Sandbox". Our app never set a sandbox up. */
function isAppSandboxExec(exec: Entry): boolean {
  return exec.host === 'sandbox' && Object.keys(exec).every((key) => key === 'host' || key === 'security')
}

/**
 * Undo tool settings that older versions of this app wrote and that do not do
 * what the app said. Only exact matches are touched: anything else is the
 * user's own choice.
 */
export function repairAppToolSettings(config: unknown): { changed: boolean; warnings: string[] } {
  const warnings: string[] = []
  if (!isEntry(config)) return { changed: false, warnings }

  const tools: Entry | undefined = isEntry(config.tools) ? config.tools : undefined

  if (listAgents(config).some((agent) => isGeneratedAllow(agent.tools?.allow))) {
    for (const [id, agent] of Object.entries(ensureCanonicalRoster(config))) {
      if (!isGeneratedAllow(agent?.tools?.allow)) continue
      delete agent.tools.allow
      if (Object.keys(agent.tools).length === 0) delete agent.tools
      warnings.push(`Removed the short tool list from assistant "${id}"`)
    }
  }

  const preset = PRESETS.find((p) => tools?.profile === p.profile && sameNames(tools.allow, p.allow))
  if (tools && preset) {
    delete tools.allow
    if (preset.alsoAllow && tools.alsoAllow === undefined) tools.alsoAllow = [...preset.alsoAllow]
    warnings.push(`Removed the tool limit of the old "${preset.profile}" preset`)
  }

  const elevated = tools?.elevated
  if (tools && isEntry(elevated) && typeof elevated.enabled === 'boolean' && elevated.allowFrom === undefined) {
    if (isEntry(config.commands) && config.commands.bash === true) {
      delete config.commands.bash
      warnings.push('Switched off the unused /bash chat command')
    }
    if (elevated.enabled && Object.keys(elevated).length === 1) {
      delete tools.elevated
      warnings.push('Removed the unused tools.elevated switch')
    }
  }

  const agents = listAgents(config)
  const scopes = [tools, ...agents.map((agent) => agent.tools)].filter(
    (scope): scope is Entry => isEntry(scope) && isEntry(scope.exec),
  )
  const sandboxed = [(config.agents as Entry | undefined)?.defaults, ...agents].some((scope) => {
    const mode = scope?.sandbox?.mode
    return mode !== undefined && mode !== 'off'
  })
  const runsElsewhere = scopes.some(({ exec }) => exec.host !== undefined && exec.host !== 'sandbox')
  for (const scope of scopes) {
    const exec = scope.exec
    if (exec.mode !== undefined && (exec.security !== undefined || exec.ask !== undefined)) {
      delete exec.security
      delete exec.ask
      warnings.push(`Kept command mode "${exec.mode}" over older command settings`)
    } else if (!sandboxed && !runsElsewhere && isAppSandboxExec(exec)) {
      scope.exec = { mode: 'deny' }
      warnings.push('Commands were sent to a sandbox that does not exist: set to "never run commands"')
    }
  }

  return { changed: warnings.length > 0, warnings }
}
