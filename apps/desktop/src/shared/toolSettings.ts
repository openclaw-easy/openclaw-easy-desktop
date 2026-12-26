type Entry = Record<string, any>

const entry = (value: unknown): Entry =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Entry) : {}

/** The on/off switches of the Tools page and where upstream keeps them under `tools`. */
const SWITCH_PATHS = {
  webSearch: ['web', 'search'],
  webFetch: ['web', 'fetch'],
  image: ['media', 'image'],
  audio: ['media', 'audio'],
  video: ['media', 'video'],
  links: ['links'],
} as const

export type ToolSwitch = keyof typeof SWITCH_PATHS
export type ToolSwitches = Record<ToolSwitch, boolean>
export const TOOL_SWITCHES = Object.keys(SWITCH_PATHS) as ToolSwitch[]

/** Upstream treats a missing value as on. */
export function readToolSwitches(config: unknown): ToolSwitches {
  const tools = entry(entry(config).tools)
  return Object.fromEntries(
    TOOL_SWITCHES.map((name) => {
      const node = SWITCH_PATHS[name].reduce<Entry>((cur, key) => entry(cur[key]), tools)
      return [name, node.enabled !== false]
    }),
  ) as ToolSwitches
}

export function setToolSwitch(config: Entry, name: ToolSwitch, enabled: boolean): void {
  const node = ['tools', ...SWITCH_PATHS[name]].reduce<Entry>((cur, key) => (cur[key] = entry(cur[key])), config)
  node.enabled = enabled
}

const LIMIT_KEYS = ['profile', 'allow', 'alsoAllow', 'deny'] as const

function toolScopes(config: unknown): { global: Entry; agents: Entry[] } {
  const entries = Object.values(entry(entry(entry(config).agents).entries))
  return { global: entry(entry(config).tools), agents: entries.map((agent) => entry(entry(agent).tools)) }
}

/** Whether a profile or tool list leaves an assistant with only part of its tools. */
export function readToolLimit(config: unknown): 'answersOnly' | 'some' | null {
  const { global, agents } = toolScopes(config)
  const profiles = (agents.length > 0 ? agents : [{} as Entry]).map((agent) => agent.profile ?? global.profile ?? 'full')
  if (profiles.every((profile) => profile === 'minimal')) return 'answersOnly'
  const listed = [global, ...agents].some((scope) => scope.allow?.length > 0 || scope.deny?.length > 0)
  return listed || profiles.some((profile) => profile !== 'full') ? 'some' : null
}

export function allowAllTools(config: Entry): void {
  const { global, agents } = toolScopes(config)
  for (const scope of [global, ...agents]) for (const key of LIMIT_KEYS) delete scope[key]
  config.tools = { profile: 'full', ...global }
}
