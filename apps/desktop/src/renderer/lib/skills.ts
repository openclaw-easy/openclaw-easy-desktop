import { patchGatewayConfig, type GatewayRequest } from '../stores/gatewayStore'

/** Installing and updating download files, and may run a package manager. */
const SLOW = { timeoutMs: 5 * 60_000 }
const PAGE_SIZE = 30

export interface InstalledSkill {
  key: string
  name: string
  description: string
  emoji?: string
  homepage?: string
  builtIn: boolean
  state: 'ready' | 'needs-setup' | 'off' | 'unavailable'
  /** Set when this app can open or remove the skill. */
  folder?: { name: string; shared: boolean }
  /** Missing programs OpenClaw knows how to install. */
  installs: Array<{ id: string; label: string }>
  /** The key the skill still needs. */
  keyName?: string
  /** What the user has to set up elsewhere. */
  manual: string[]
}

const lastPart = (path: string) => path.split(/[\\/]/).pop()!
const parent = (path: string) => path.replace(/[\\/][^\\/]+$/, '')

export async function loadSkills(request: GatewayRequest, agentId: string): Promise<InstalledSkill[]> {
  const { workspaceDir, managedSkillsDir, skills } = await request('skills.status', { agentId, refresh: true })

  const folderOf = (skill: any): InstalledSkill['folder'] => {
    const dir = parent(skill.baseDir)
    if (dir === managedSkillsDir) return { name: lastPart(skill.baseDir), shared: true }
    if (lastPart(dir) === 'skills' && parent(dir) === workspaceDir) return { name: lastPart(skill.baseDir), shared: false }
  }

  return skills
    .filter((skill: any) => skill.source !== 'openclaw-workshop')
    .map((skill: any) => {
      const { missing } = skill
      const programs = [...missing.bins, ...missing.anyBins]
      const installs = programs.length > 0 ? skill.install.map(({ id, label }: any) => ({ id, label })) : []
      const keyName = missing.env.includes(skill.primaryEnv) ? skill.primaryEnv : undefined
      const unavailable = skill.platformIncompatible || skill.blockedByAllowlist || skill.blockedByAgentFilter
      return {
        key: skill.skillKey,
        name: skill.name,
        description: skill.description,
        emoji: skill.emoji,
        homepage: skill.homepage,
        builtIn: skill.source === 'openclaw-bundled',
        state: skill.disabled ? 'off' : unavailable ? 'unavailable' : skill.eligible ? 'ready' : 'needs-setup',
        folder: folderOf(skill),
        installs,
        keyName,
        manual: [
          ...(installs.length > 0 ? [] : programs),
          ...missing.env.filter((name: string) => name !== keyName),
          ...missing.config,
        ],
      }
    })
}

export async function setSkillEnabled(request: GatewayRequest, skill: InstalledSkill, enabled: boolean): Promise<void> {
  await request('skills.update', { skillKey: skill.key, enabled })
}

export async function saveSkillKey(request: GatewayRequest, skill: InstalledSkill, apiKey: string): Promise<void> {
  await request('skills.update', { skillKey: skill.key, apiKey })
}

export async function installRequirement(
  request: GatewayRequest,
  agentId: string,
  skill: InstalledSkill,
  installId: string,
): Promise<void> {
  await request('skills.install', { agentId, name: skill.name, installId, ...SLOW }, SLOW)
}

/** Returns how many skills got a new version. */
export async function updateSkills(request: GatewayRequest, agentId: string): Promise<number> {
  const { config } = await request('skills.update', { agentId, source: 'clawhub', all: true }, SLOW)
  return config.results.filter((result: any) => result.changed).length
}

export interface SkillOffer {
  /** Names the publisher too: several publishers can use one skill name. */
  installRef: string
  name: string
  summary: string
  publisher?: string
  official: boolean
  scanned: boolean
  url?: string
  canInspect: boolean
}

const pageOf = (registry: string, publisher: string, slug: string) =>
  `${registry}/${encodeURIComponent(publisher)}/skills/${encodeURIComponent(slug)}`

export async function searchSkills(
  request: GatewayRequest,
  query: string,
  cursor?: string,
): Promise<{ offers: SkillOffer[]; next?: string }> {
  const text = query.trim()
  const { results, nextCursor } = await request('skills.search', {
    limit: PAGE_SIZE,
    ...(text ? { query: text } : cursor ? { cursor } : {}),
  })
  return {
    next: nextCursor,
    offers: results.map((result: any) => ({
      installRef: result.installRef,
      name: result.displayName,
      summary: result.summary ?? '',
      publisher: result.ownerHandle ?? undefined,
      official: result.official === true,
      scanned: result.trustState !== 'not-scanned-by-clawhub',
      url: result.ownerHandle ? pageOf(result.registry, result.ownerHandle, result.slug) : undefined,
      canInspect: !result.installOnly,
    })),
  }
}

/** The skill with exactly this publisher and name, as ClawHub describes it now. */
export async function findSkill(request: GatewayRequest, installRef: string): Promise<SkillOffer | undefined> {
  const { registry, skill, owner } = await request('skills.detail', { slug: installRef })
  if (!skill || `@${owner?.handle}/${skill.slug}`.toLowerCase() !== installRef.toLowerCase()) return undefined
  return {
    installRef,
    name: skill.displayName,
    summary: skill.summary ?? '',
    publisher: owner.handle,
    official: skill.isOfficial === true,
    scanned: true,
    url: registry ? pageOf(registry, owner.handle, skill.slug) : undefined,
    canInspect: true,
  }
}

export type SafetyCheck = 'clean' | 'warning' | 'blocked' | 'unknown'

/** What ClawHub says about a skill. The Gateway checks again when it installs. */
export async function checkSkill(request: GatewayRequest, offer: SkillOffer): Promise<SafetyCheck> {
  if (!offer.canInspect) return 'unknown'
  const { moderation, security } = await request('skills.detail', { slug: offer.installRef })
  if (moderation?.isMalwareBlocked || security?.scanStatus === 'malicious') return 'blocked'
  if (moderation?.isSuspicious || security?.hasWarnings) return 'warning'
  return security?.scanStatus === 'clean' ? 'clean' : 'unknown'
}

/**
 * The only way this app installs a skill. The Gateway refuses skills that
 * ClawHub blocks; never add a second way in for when it says no.
 */
export async function installSkill(request: GatewayRequest, agentId: string, offer: SkillOffer): Promise<void> {
  await request('skills.install', { agentId, source: 'clawhub', slug: offer.installRef }, SLOW)
}

export interface LearnedSkills {
  learning: boolean
  active: Array<{ name: string; description: string }>
  archived: string[]
}

export async function loadLearnedSkills(request: GatewayRequest, agentId: string): Promise<LearnedSkills> {
  const { mode, skills, archived } = await request('skills.workshop.list', { agentId })
  return {
    learning: mode !== 'off',
    active: skills.map(({ name, description }: any) => ({ name, description })),
    archived: archived.filter((skill: any) => !skill.live).map((skill: any) => skill.name),
  }
}

export async function archiveLearnedSkill(request: GatewayRequest, agentId: string, name: string): Promise<void> {
  await request('skills.workshop.archive', { agentId, name })
}

export async function restoreLearnedSkill(request: GatewayRequest, agentId: string, name: string): Promise<void> {
  await request('skills.workshop.restore', { agentId, name })
}

export async function setLearning(request: GatewayRequest, on: boolean): Promise<void> {
  const mode = on ? 'auto' : 'off'
  await patchGatewayConfig(() => ({ plugins: { entries: { 'skill-workshop': { config: { autonomous: { mode } } } } } }), request)
}
