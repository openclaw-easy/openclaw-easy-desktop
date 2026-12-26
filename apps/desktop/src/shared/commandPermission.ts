/**
 * "When the assistant wants to run a command on this computer": one setting on
 * top of upstream's `tools.exec.mode`.
 *
 * The Gateway applies the stricter of openclaw.json and its saved approvals
 * (upstream src/infra/exec-approvals-effective.ts), so reading looks at both
 * and writing has to clear old limits in both.
 */

export const COMMAND_MODES = ['ask', 'allowlist', 'full', 'deny'] as const
export type CommandMode = (typeof COMMAND_MODES)[number]

/** `auto` and `askAlways` can only be set outside this app. */
export type CommandState = CommandMode | 'auto' | 'askAlways'

export interface CommandPermission {
  state: CommandState | 'mixed'
  perAgent: Record<string, CommandState>
  /** At least one assistant does not have the command tool at all. */
  blockedByTools: boolean
  /** Commands run on another connected device instead of this computer. */
  otherDevice: boolean
  /** Commands a person approved or added. */
  approvedCount: number
  /** The approved list still holds the commands older versions of this app added. */
  appListActive: boolean
}

/**
 * What older versions of this app saved as "common safe commands". It includes
 * shells, so with it "only approved commands" allows practically anything.
 */
export const APP_APPROVED_COMMANDS = (
  'cat ls grep find jq head tail cut sort uniq wc tr file stat pwd echo date sed awk less more diff ' +
  'patch curl wget ping nc telnet ssh scp rsync cp mv rm mkdir rmdir touch chmod chown ln tar zip unzip ' +
  'gzip gunzip bzip2 bunzip2 xz git python python3 node ruby perl php java javac go cargo rustc npm ' +
  'yarn pip pip3 brew gem apt yum make cmake gcc g++ clang uname whoami hostname uptime df du ps top ' +
  'htop kill killall free lsof netstat bash sh zsh fish which env export source docker kubectl ' +
  'terraform ansible vim nano emacs base64 openssl gpg column comm csplit expand fmt fold join nl paste ' +
  'printenv printf seq shuf split tac tee timeout watch xargs yes bc dc expr factor numfmt shred sum ' +
  'truncate md5 sha1sum sha256sum'
).split(' ')

type Entry = Record<string, any>
type Security = 'deny' | 'allowlist' | 'full'
type Ask = 'off' | 'on-miss' | 'always'

const SECURITY: readonly Security[] = ['deny', 'allowlist', 'full']
const ASK: readonly Ask[] = ['off', 'on-miss', 'always']
const MODE_POLICY: Record<CommandMode | 'auto', { security: Security; ask: Ask }> = {
  deny: { security: 'deny', ask: 'off' },
  allowlist: { security: 'allowlist', ask: 'off' },
  ask: { security: 'allowlist', ask: 'on-miss' },
  auto: { security: 'allowlist', ask: 'on-miss' },
  full: { security: 'full', ask: 'off' },
}
const POLICY_KEYS = ['host', 'mode', 'security', 'ask'] as const
const EXEC_TOOL_NAMES = ['exec', 'bash', 'group:runtime', '*']

const entry = (value: unknown): Entry =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Entry) : {}
const list = (value: unknown): any[] => (Array.isArray(value) ? value : [])

function agentEntries(config: unknown): Record<string, Entry> {
  const entries = entry(entry(entry(config).agents).entries)
  return Object.keys(entries).length > 0 ? entries : { main: {} }
}

function hasExecTool(global: Entry, agent: Entry): boolean {
  const names = (value: unknown) => list(value).some((name) => EXEC_TOOL_NAMES.includes(name))
  const profile = agent.profile ?? global.profile
  if ((profile === 'minimal' || profile === 'messaging') && !names(agent.alsoAllow) && !names(global.alsoAllow)) {
    return false
  }
  return [global, agent].every((scope) => !names(scope.deny) && (list(scope.allow).length === 0 || names(scope.allow)))
}

function requestedPolicy(global: Entry, agent: Entry): { mode?: string; security: Security; ask: Ask } {
  const own = agent.security !== undefined || agent.ask !== undefined
  const mode: unknown = agent.mode ?? (own ? undefined : global.mode)
  const policy = MODE_POLICY[mode as CommandMode]
  if (policy) return { mode: mode as string, ...policy }
  const inherited = MODE_POLICY[global.mode as CommandMode] ?? global
  return {
    security: agent.security ?? inherited.security ?? 'full',
    ask: agent.ask ?? inherited.ask ?? 'off',
  }
}

function hostLimit(approvals: Entry, agentId: string, field: 'security' | 'ask'): any {
  const agents = entry(approvals.agents)
  return entry(agents[agentId])[field] ?? entry(agents['*'])[field] ?? entry(approvals.defaults)[field]
}

function agentState(config: Entry, approvals: Entry, agentId: string, agent: Entry): CommandState {
  const globalTools = entry(config.tools)
  const agentTools = entry(agent.tools)
  const globalExec = entry(globalTools.exec)
  const agentExec = entry(agentTools.exec)

  const sandbox = entry(agent.sandbox).mode ?? entry(entry(entry(config.agents).defaults).sandbox).mode ?? 'off'
  const deadSandbox = (agentExec.host ?? globalExec.host) === 'sandbox' && sandbox === 'off'
  if (deadSandbox || !hasExecTool(globalTools, agentTools)) return 'deny'

  const requested = requestedPolicy(globalExec, agentExec)
  const hostSecurity = hostLimit(approvals, agentId, 'security') ?? requested.security
  const hostAsk = hostLimit(approvals, agentId, 'ask') ?? requested.ask
  const security = SECURITY[Math.min(SECURITY.indexOf(requested.security), SECURITY.indexOf(hostSecurity))]
  const ask = ASK[Math.max(ASK.indexOf(requested.ask), ASK.indexOf(hostAsk))]

  if (security === 'deny') return 'deny'
  if (ask === 'always') return 'askAlways'
  if (security === 'full') return 'full'
  if (ask === 'off') return 'allowlist'
  return requested.mode === 'auto' ? 'auto' : 'ask'
}

const isAppApproval = (item: any): boolean =>
  !item?.source && !item?.argPattern && APP_APPROVED_COMMANDS.includes(item?.pattern)

function holdsAppList(agent: unknown): boolean {
  const patterns = new Set(list(entry(agent).allowlist).filter(isAppApproval).map((item) => item.pattern))
  return patterns.size === APP_APPROVED_COMMANDS.length
}

/** What really happens today, from openclaw.json and the `exec.approvals.get` file. */
export function readCommandPermission(config: unknown, approvals: unknown): CommandPermission {
  const cfg = entry(config)
  const file = entry(approvals)
  const agents = Object.entries(agentEntries(cfg))
  const perAgent = Object.fromEntries(agents.map(([id, agent]) => [id, agentState(cfg, file, id, entry(agent))]))
  const states = new Set(Object.values(perAgent))
  const hosts = [cfg, ...agents.map(([, agent]) => agent)].map((scope) => entry(entry(entry(scope).tools).exec).host)

  const approved = new Set<string>()
  for (const agent of Object.values(entry(file.agents))) {
    const items = list(entry(agent).allowlist)
    for (const item of holdsAppList(agent) ? items.filter((i) => !isAppApproval(i)) : items) {
      approved.add(`${item?.pattern}\n${item?.argPattern ?? ''}`)
    }
  }
  return {
    state: states.size === 1 ? [...states][0] : 'mixed',
    perAgent,
    blockedByTools: agents.some(([, agent]) => !hasExecTool(entry(cfg.tools), entry(entry(agent).tools))),
    otherDevice: hosts.includes('node'),
    approvedCount: approved.size,
    appListActive: Object.values(entry(file.agents)).some(holdsAppList),
  }
}

/** `config.patch` body that makes `mode` apply to every assistant. */
export function commandModePatch(config: unknown, mode: CommandMode): Entry {
  const cfg = entry(config)
  const cleared = (exec: Entry) =>
    Object.fromEntries(POLICY_KEYS.filter((key) => exec[key] !== undefined).map((key) => [key, null]))

  const entries: Entry = {}
  for (const [id, agent] of Object.entries(agentEntries(cfg))) {
    const exec = cleared(entry(entry(entry(agent).tools).exec))
    if (Object.keys(exec).length > 0) entries[id] = { tools: { exec } }
  }
  return {
    tools: { exec: { ...cleared(entry(entry(cfg.tools).exec)), mode } },
    ...(Object.keys(entries).length > 0 ? { agents: { entries } } : {}),
  }
}

/**
 * The saved approvals without the limits that would override the chosen mode
 * and without the list older versions of this app added. Commands people
 * approved stay. Null when there is nothing to change.
 */
export function clearOldApprovals(approvals: unknown): Entry | null {
  const file = structuredClone(entry(approvals))
  const agents = entry(file.agents)
  const hadAppList = Object.values(agents).some(holdsAppList)
  let changed = false
  const drop = (scope: Entry, key: string) => {
    if (scope[key] === undefined) return
    delete scope[key]
    changed = true
  }

  for (const scope of [entry(file.defaults), ...Object.values(agents).map(entry)]) {
    drop(scope, 'security')
    drop(scope, 'ask')
    if (holdsAppList(scope)) {
      scope.allowlist = scope.allowlist.filter((item: any) => !isAppApproval(item))
      if (scope.allowlist.length === 0) delete scope.allowlist
      drop(scope, 'autoAllowSkills')
      changed = true
    }
  }
  if (hadAppList) drop(entry(file.defaults), 'autoAllowSkills')
  return changed ? file : null
}

/**
 * Set the starting mode of a new install. Does nothing when any command
 * setting exists already, so it never changes a choice somebody made.
 */
export function setInitialCommandMode(config: Entry, mode: CommandMode): boolean {
  const scopes = [config, ...Object.values(agentEntries(config))].map((scope) => entry(entry(scope.tools).exec))
  if (scopes.some((exec) => POLICY_KEYS.some((key) => exec[key] !== undefined))) return false
  config.tools = { ...entry(config.tools), exec: { ...entry(entry(config.tools).exec), mode } }
  return true
}
