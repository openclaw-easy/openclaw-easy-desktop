import { createHash } from 'crypto'
import { readdir, readFile, writeFile, copyFile, stat, lstat, rename, rm, mkdir } from 'fs/promises'
import { dirname, join, relative, resolve, sep } from 'path'
import { existsSync } from 'fs'
import { safeOpenWorkspaceDir } from '../safe-open-path'
import { getAgent } from './agent-roster'
import { RESETTABLE_FILES } from '../../shared/workspaceFiles'
import { readOpenClawConfig } from '../utils/openclaw-config-file'

export interface WorkspaceFile {
  /** Path inside the workspace with forward slashes, e.g. "memory/people/anna.md". */
  name: string
  size: number
  modified: number
}

type Failure = { success: false; error: string; conflict?: boolean }
type Outcome = { success: boolean; error?: string }

// Desktop's default (routing) agent id. The main agent's workspace is the
// bare `~/.openclaw/workspace`; every other agent gets its own dir.
const DEFAULT_AGENT_ID = 'main'

const INVALID_NAME: Failure = { success: false, error: 'Invalid filename' }

const hashOf = (content: string | Buffer): string => createHash('sha256').update(content).digest('hex')

const isMemory = (name: string): boolean =>
  name === 'USER.md' || name === 'MEMORY.md' || name.startsWith('memory/')

async function readIfPresent(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path)
  } catch (error: any) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

/**
 * The Markdown files and installed skills of an assistant's workspace.
 * OpenClaw reads them from disk, so this works whether or not the assistant is
 * running. Every save names the version it is based on, because the assistant
 * writes them too.
 */
export class WorkspaceManager {
  constructor(
    private readonly templateDirs: string[],
    private readonly home: string,
  ) {}

  /**
   * Resolve the workspace directory for an agent. Mirrors the gateway's
   * `resolveAgentWorkspaceDir` (src/agents/agent-scope-config.ts) so the
   * desktop edits exactly the files the agent injects as Project Context:
   *   1. a configured `agents.list[].workspace` wins
   *   2. main agent → `OPENCLAW_WORKSPACE_DIR` or `~/.openclaw/workspace`
   *      (or `agents.defaults.workspace` when set)
   *   3. other agent → `<defaults.workspace>/<id>` or sibling
   *      `~/.openclaw/workspace-<id>`
   * agentId comes from the renderer; the PATH is always derived here from
   * trusted config — the renderer never supplies a raw filesystem path.
   */
  private resolveDir(agentId?: string): string {
    const id = (agentId || DEFAULT_AGENT_ID).trim() || DEFAULT_AGENT_ID

    let cfg: any = {}
    try {
      cfg = readOpenClawConfig(join(this.home, '.openclaw', 'openclaw.json'))
    } catch {
      // Unreadable config — fall back to the default layout below.
    }

    const entry = getAgent(cfg, id)
    const configured = typeof entry?.workspace === 'string' ? entry.workspace.trim() : ''
    if (configured) return this.expandHome(configured)

    const fallback =
      typeof cfg?.agents?.defaults?.workspace === 'string'
        ? cfg.agents.defaults.workspace.trim()
        : ''

    if (id === DEFAULT_AGENT_ID) {
      if (fallback) return this.expandHome(fallback)
      const envDir = process.env.OPENCLAW_WORKSPACE_DIR?.trim()
      return envDir ? resolve(envDir) : join(this.home, '.openclaw', 'workspace')
    }
    return fallback
      ? join(this.expandHome(fallback), id)
      : join(this.home, '.openclaw', `workspace-${id}`)
  }

  /** Expand a leading `~` to the home dir (config paths may be tilde-prefixed). */
  private expandHome(p: string): string {
    if (p === '~') return this.home
    if (p.startsWith('~/') || p.startsWith('~\\')) return join(this.home, p.slice(2))
    return p
  }

  /** Absolute path of an editable file: `*.md` in the workspace or anywhere under `memory/`. */
  private resolveFile(name: string, agentId?: string): string | null {
    const root = this.resolveDir(agentId)
    const full = resolve(root, name)
    const normalized = relative(root, full).split(sep).join('/')
    const allowed = /^[^/]+\.md$/.test(normalized) || /^memory\/.+\.md$/.test(normalized)
    return allowed && normalized === name ? full : null
  }

  private async describe(names: string[], agentId?: string): Promise<{ success: boolean; files?: WorkspaceFile[]; error?: string }> {
    const root = this.resolveDir(agentId)
    const files: WorkspaceFile[] = []
    for (const name of names) {
      try {
        const stats = await stat(join(root, name))
        if (stats.isFile()) files.push({ name, size: stats.size, modified: stats.mtimeMs })
      } catch {
        // Missing or gone since it was listed.
      }
    }
    return { success: true, files }
  }

  private async markdownIn(dir: string, recursive = false): Promise<string[]> {
    if (!existsSync(dir)) return []
    const entries = (await readdir(dir, { recursive })) as string[]
    return entries
      .map((entry) => entry.split(sep).join('/'))
      .filter((entry) => entry.endsWith('.md'))
      .sort((a, b) => a.localeCompare(b))
  }

  async listFiles(agentId?: string) {
    try {
      return await this.describe(await this.markdownIn(this.resolveDir(agentId)), agentId)
    } catch (error: any) {
      return { success: false, error: error.message as string }
    }
  }

  /** What the assistant remembers: USER.md, MEMORY.md and everything under memory/. */
  async listMemory(agentId?: string) {
    try {
      const notes = await this.markdownIn(join(this.resolveDir(agentId), 'memory'), true)
      return await this.describe(['USER.md', 'MEMORY.md', ...notes.map((name) => `memory/${name}`)], agentId)
    } catch (error: any) {
      return { success: false, error: error.message as string }
    }
  }

  async readFile(name: string, agentId?: string): Promise<{ success: boolean; content?: string; hash?: string; error?: string }> {
    const path = this.resolveFile(name, agentId)
    if (!path) return INVALID_NAME
    try {
      const data = await readFile(path)
      return { success: true, content: data.toString('utf-8'), hash: hashOf(data) }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  }

  /** `expectedHash` is the hash the edit is based on; null means the file must not exist yet. */
  async writeFile(
    name: string,
    content: string,
    expectedHash: string | null,
    agentId?: string,
  ): Promise<{ success: boolean; hash?: string; error?: string; conflict?: boolean }> {
    const path = this.resolveFile(name, agentId)
    if (!path) return INVALID_NAME
    try {
      const current = await readIfPresent(path)
      if ((current ? hashOf(current) : null) !== expectedHash) {
        return { success: false, conflict: true, error: `${name} was changed in the meantime` }
      }
      // A copy of a memory would keep what the person wants forgotten.
      if (current && !isMemory(name)) await copyFile(path, `${path}.bak`)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, content, 'utf-8')
      return { success: true, hash: hashOf(content) }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  }

  async createFile(name: string, agentId?: string): Promise<Outcome> {
    const result = await this.writeFile(name, `# ${name.replace(/\.md$/, '')}\n`, null, agentId)
    return result.conflict ? { success: false, error: `File "${name}" already exists` } : result
  }

  async deleteFile(name: string, agentId?: string): Promise<Outcome> {
    const path = this.resolveFile(name, agentId)
    if (!path) return INVALID_NAME
    try {
      await rm(path)
      await rm(`${path}.bak`, { force: true })
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  }

  /** Put back the text OpenClaw ships for a core file. */
  async resetFile(name: string, agentId?: string): Promise<Outcome> {
    if (!RESETTABLE_FILES.includes(name)) return INVALID_NAME
    try {
      for (const dir of this.templateDirs) {
        const template = await readIfPresent(join(dir, name))
        if (!template) continue
        const text = template.toString('utf-8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n\s*/, '')
        const current = await this.readFile(name, agentId)
        return await this.writeFile(name, text, current.hash ?? null, agentId)
      }
      return { success: false, error: `No default text found for ${name}` }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  }

  /**
   * Reveal the agent's workspace directory in the OS file manager so the
   * user can drop in files the markdown editor can't handle (images,
   * non-context files, `skills/<x>/SKILL.md`). Creates the dir on demand
   * so a freshly-added agent always opens to something.
   */
  async openDir(agentId?: string): Promise<{ success: boolean; error?: string }> {
    const workspaceDir = this.resolveDir(agentId)
    try {
      if (!existsSync(workspaceDir)) {
        await mkdir(workspaceDir, { recursive: true })
      }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
    return safeOpenWorkspaceDir(workspaceDir)
  }

  /** `agentId` null means the folder all assistants share, `~/.openclaw/skills`. */
  private async skillDir(folder: string, agentId: string | null): Promise<string> {
    const root = agentId === null ? join(this.home, '.openclaw') : this.resolveDir(agentId)
    const dir = join(root, 'skills', folder)
    // No dots: that rules out "..", and "x.app", which the Finder would run.
    const found = /^\w[\w-]*$/.test(folder) && (await lstat(dir)).isDirectory()
    if (!found) throw new Error(`No installed skill in folder "${folder}"`)
    return dir
  }

  async openSkill(folder: string, agentId: string | null): Promise<Outcome> {
    try {
      return await safeOpenWorkspaceDir(await this.skillDir(folder, agentId))
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  }

  /** The Gateway can install skills but not remove them. */
  async removeSkill(folder: string, agentId: string | null): Promise<Outcome> {
    try {
      const dir = await this.skillDir(folder, agentId)
      // Untrack first: an update reinstalls every tracked skill.
      const lockPath = join(dirname(dirname(dir)), '.clawhub', 'lock.json')
      const lock = await readIfPresent(lockPath)
      const tracked = lock && JSON.parse(lock.toString('utf-8'))
      if (tracked?.skills?.[folder]) {
        delete tracked.skills[folder]
        await writeFile(`${lockPath}.tmp`, `${JSON.stringify(tracked, null, 2)}\n`, 'utf-8')
        await rename(`${lockPath}.tmp`, lockPath)
      }
      await rm(dir, { recursive: true })
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  }
}
