import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

vi.mock('../safe-open-path', () => ({ safeOpenWorkspaceDir: vi.fn(async () => ({ success: true })) }))

import { WorkspaceManager } from './workspace-manager'

describe('WorkspaceManager', () => {
  let home: string
  let ws: string
  let mgr: WorkspaceManager

  const put = (name: string, content: string, dir = ws) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    fs.writeFileSync(path.join(dir, name), content)
  }
  const get = (name: string, dir = ws) => fs.readFileSync(path.join(dir, name), 'utf8')
  const hashOf = async (name: string, agentId?: string) => (await mgr.readFile(name, agentId)).hash!

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-manager-test-'))
    vi.stubEnv('OPENCLAW_WORKSPACE_DIR', '')
    ws = path.join(home, '.openclaw', 'workspace')
    fs.mkdirSync(ws, { recursive: true })
    const templates = path.join(home, 'templates')
    put('SOUL.md', '---\ntitle: "SOUL.md template"\n---\n\n# Default personality\n', templates)
    put('USER.md', '# Default about you\n', templates)
    mgr = new WorkspaceManager([path.join(home, 'missing'), templates], home)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    fs.rmSync(home, { recursive: true, force: true })
  })

  it('lists everything the assistant remembers, subfolders included', async () => {
    put('MEMORY.md', 'm')
    put('USER.md', 'u')
    put('SOUL.md', 's')
    put('memory/2026-12-01.md', 'd')
    put('memory/people/anna.md', 'a')
    put('memory/ignore.txt', 'x')
    const res = await mgr.listMemory()
    expect(res.success).toBe(true)
    expect(res.files!.map((f) => f.name)).toEqual(['USER.md', 'MEMORY.md', 'memory/2026-12-01.md', 'memory/people/anna.md'])
  })

  it('has nothing to list before the workspace exists', async () => {
    fs.rmSync(ws, { recursive: true })
    expect(await mgr.listMemory()).toEqual({ success: true, files: [] })
    expect(await mgr.listFiles()).toEqual({ success: true, files: [] })
  })

  it('keeps assistants apart', async () => {
    put('MEMORY.md', 'main')
    put('MEMORY.md', 'work', path.join(home, '.openclaw', 'workspace-work'))
    expect((await mgr.readFile('MEMORY.md', 'work')).content).toBe('work')
    expect((await mgr.readFile('MEMORY.md')).content).toBe('main')
  })

  it.each(['notes.md', 'MEMORY.md', 'memory/people/anna.md'])('opens, saves and deletes %s', async (name) => {
    put(name, 'old')
    const saved = await mgr.writeFile(name, 'new', await hashOf(name))
    expect(saved).toEqual({ success: true, hash: await hashOf(name) })
    expect(get(name)).toBe('new')
    expect((await mgr.deleteFile(name)).success).toBe(true)
    expect(fs.existsSync(path.join(ws, name))).toBe(false)
  })

  it.each(['../outside.md', 'memory/../../outside.md', '/etc/hosts.md', 'notes.txt', 'skills/x/SKILL.md', 'memory', ''])(
    'refuses %j',
    async (name) => {
      expect((await mgr.readFile(name)).success).toBe(false)
      expect((await mgr.writeFile(name, 'x', null)).success).toBe(false)
      expect((await mgr.deleteFile(name)).success).toBe(false)
    },
  )

  it('does not overwrite what the assistant wrote in the meantime', async () => {
    put('MEMORY.md', 'old')
    const hash = await hashOf('MEMORY.md')
    put('MEMORY.md', 'the assistant added this')
    expect(await mgr.writeFile('MEMORY.md', 'mine', hash)).toMatchObject({ success: false, conflict: true })
    expect(get('MEMORY.md')).toBe('the assistant added this')
  })

  it('does not bring back a file that was deleted in the meantime', async () => {
    put('SOUL.md', 'old')
    const hash = await hashOf('SOUL.md')
    fs.rmSync(path.join(ws, 'SOUL.md'))
    expect(await mgr.writeFile('SOUL.md', 'mine', hash)).toMatchObject({ success: false, conflict: true })
    expect(fs.existsSync(path.join(ws, 'SOUL.md'))).toBe(false)
  })

  it('creates a file only when there is none', async () => {
    expect((await mgr.createFile('PERSONA.md')).success).toBe(true)
    expect(get('PERSONA.md')).toBe('# PERSONA\n')
    put('PERSONA.md', 'mine')
    expect((await mgr.createFile('PERSONA.md')).success).toBe(false)
    expect(get('PERSONA.md')).toBe('mine')
  })

  it('keeps the previous version of a file, but not of things to forget', async () => {
    put('SOUL.md', 'old')
    await mgr.writeFile('SOUL.md', 'new', await hashOf('SOUL.md'))
    expect(get('SOUL.md.bak')).toBe('old')

    put('MEMORY.md', 'secret')
    await mgr.writeFile('MEMORY.md', 'new', await hashOf('MEMORY.md'))
    expect(fs.existsSync(path.join(ws, 'MEMORY.md.bak'))).toBe(false)
  })

  it('deletes the copy an earlier version of the app kept', async () => {
    put('MEMORY.md', 'new')
    put('MEMORY.md.bak', 'secret')
    await mgr.deleteFile('MEMORY.md')
    expect(fs.readdirSync(ws)).toEqual([])
  })

  it('resets a core file to the text OpenClaw ships', async () => {
    put('SOUL.md', 'mine')
    expect((await mgr.resetFile('SOUL.md')).success).toBe(true)
    expect(get('SOUL.md')).toBe('# Default personality\n')
    expect(get('SOUL.md.bak')).toBe('mine')
  })

  it('changes nothing when there is no default text', async () => {
    put('AGENTS.md', 'mine')
    expect((await mgr.resetFile('AGENTS.md')).success).toBe(false)
    expect((await mgr.resetFile('MEMORY.md')).success).toBe(false)
    expect(get('AGENTS.md')).toBe('mine')
  })

  describe('installed skills', () => {
    const lock = (dir = ws) => JSON.parse(get('.clawhub/lock.json', dir))

    it('removes a skill and stops tracking it, so an update cannot bring it back', async () => {
      put('skills/weather/SKILL.md', 'w')
      put('skills/notes/SKILL.md', 'n')
      put('.clawhub/lock.json', JSON.stringify({ version: 1, skills: { weather: { version: '1.0.0' }, notes: { version: '2.0.0' } } }))
      expect(await mgr.removeSkill('weather', 'main')).toEqual({ success: true })
      expect(fs.readdirSync(path.join(ws, 'skills'))).toEqual(['notes'])
      expect(lock()).toEqual({ version: 1, skills: { notes: { version: '2.0.0' } } })
    })

    it("finds the right assistant's skill", async () => {
      const work = path.join(home, '.openclaw', 'workspace-work')
      put('skills/weather/SKILL.md', 'main')
      put('skills/weather/SKILL.md', 'work', work)
      expect((await mgr.removeSkill('weather', 'work')).success).toBe(true)
      expect(fs.existsSync(path.join(work, 'skills', 'weather'))).toBe(false)
      expect(get('skills/weather/SKILL.md')).toBe('main')
    })

    it('removes skills from the shared folder that earlier versions of the app installed to', async () => {
      const shared = path.join(home, '.openclaw')
      put('skills/weather/SKILL.md', 'shared', shared)
      put('skills/weather/SKILL.md', 'mine')
      expect((await mgr.removeSkill('weather', null)).success).toBe(true)
      expect(fs.existsSync(path.join(shared, 'skills', 'weather'))).toBe(false)
      expect(get('skills/weather/SKILL.md')).toBe('mine')
    })

    it.each(['..', '.', '', 'a/b', 'a\\b', '../memory', 'x.app'])('refuses the folder name "%s"', async (name) => {
      put('memory/a.md', 'a')
      expect((await mgr.removeSkill(name, 'main')).success).toBe(false)
      expect((await mgr.openSkill(name, 'main')).success).toBe(false)
      expect(get('memory/a.md')).toBe('a')
    })

    it('never deletes through a link', async () => {
      const elsewhere = path.join(home, 'project')
      put('SKILL.md', 'keep', elsewhere)
      fs.mkdirSync(path.join(ws, 'skills'), { recursive: true })
      fs.symlinkSync(elsewhere, path.join(ws, 'skills', 'linked'))
      expect((await mgr.removeSkill('linked', 'main')).success).toBe(false)
      expect(get('SKILL.md', elsewhere)).toBe('keep')
    })

    it('says so when the skill is not there', async () => {
      expect((await mgr.removeSkill('weather', 'main')).success).toBe(false)
    })
  })
})
