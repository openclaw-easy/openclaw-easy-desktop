import { describe, it, expect, vi } from 'vitest'

const exposed: Record<string, any> = {}
vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: (name: string, api: any) => { exposed[name] = api } },
  ipcRenderer: { invoke: vi.fn(), on: vi.fn(), once: vi.fn(), send: vi.fn(), removeListener: vi.fn(), removeAllListeners: vi.fn() },
}))

describe('what a page of the app can ask the main process to do', () => {
  it('cannot install a skill, a plugin or a hook, and cannot run commands', async () => {
    Object.assign(process, { contextIsolated: true })
    await import('./index')
    const names = Object.values(exposed).flatMap((api) => Object.keys(api))
    expect(names.length).toBeGreaterThan(50)
    expect(names.filter((name) => /skill/i.test(name)).sort()).toEqual(['openSkillFolder', 'removeSkill'])
    expect(names.filter((name) => /plugin|hook|command|terminal/i.test(name))).toEqual([])
  })
})
