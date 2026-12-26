/**
 * Setting up the bundled OpenClaw under ~/.openclaw-easy/app.
 *
 * The payload is whatever prepare-openclaw-bundle.mjs put into the app, so nothing
 * here may list its parts: 2026.7.27 shipped a list that left out `vendor/`, and no
 * installed app could start its assistant.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { OpenClawBundle } from './openclaw-bundle'
import type { SetupState } from '../shared/assistantStatus'

let tmp: string
let resourceDir: string
let installDir: string
let bundle: OpenClawBundle
let states: SetupState[]
/** What `bun install` does; replaced by tests that need it to fail. */
let installPackages: (dir: string) => Promise<void>
/** What the app does before an update: it saves the data, and says where. */
let saveData: ((version: string) => Promise<string | null>) | null

const write = (file: string, body: string): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, body)
}
const installed = (relative: string) => fs.existsSync(path.join(installDir, relative))
const installedCommit = () => JSON.parse(fs.readFileSync(path.join(installDir, 'bundle-stamp.json'), 'utf8')).commit

const ship = (commit: string) => {
  fs.rmSync(resourceDir, { recursive: true, force: true })
  write(path.join(resourceDir, 'package.json'), JSON.stringify({ name: 'openclaw', version: `2026.${commit}` }))
  write(path.join(resourceDir, 'openclaw.mjs'), `console.log('OpenClaw ${commit}')`)
  write(path.join(resourceDir, 'bundle-stamp.json'), JSON.stringify({ commit }))
  write(path.join(resourceDir, 'dist', 'entry.js'), '// dist')
  write(path.join(resourceDir, 'vendor', 'openclaw-media-core', 'package.json'), '{"name":"@openclaw/media-core"}')
  write(path.join(resourceDir, 'new-in-this-release', 'data.bin'), 'x')
}

/** A new app start: nothing is remembered but the files. */
const launchApp = () => {
  bundle = new OpenClawBundle(path.join(tmp, 'Resources'), path.join(tmp, 'home'), (dir) => installPackages(dir))
  states = []
  bundle.onSetupState = (state) => states.push(state)
  bundle.beforeReplace = saveData
  return bundle.ensureInstalled()
}

beforeEach(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ocbundle-')))
  resourceDir = path.join(tmp, 'Resources', 'openclaw')
  installDir = path.join(tmp, 'home', '.openclaw-easy', 'app')
  for (const binary of ['bun-windows.exe', 'bun-arm64', 'bun-x64']) write(path.join(tmp, 'Resources', 'bun', binary), '')
  for (const binary of ['node-windows.exe', 'node-arm64', 'node-x64']) write(path.join(tmp, 'Resources', 'node', binary), '')
  installPackages = async (dir) => write(path.join(dir, 'node_modules', 'zod', 'index.js'), '// dep')
  saveData = null
  ship('1')
})
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }))

describe('setting up the bundled OpenClaw', () => {
  it('installs everything the app ships, and its packages', async () => {
    await launchApp()
    expect(fs.readdirSync(installDir).sort()).toEqual([...fs.readdirSync(resourceDir), 'node_modules'].sort())
    expect(installed('vendor/openclaw-media-core/package.json')).toBe(true)
    expect(states).toEqual(['installing', 'ready'])
  })

  it('leaves a finished installation alone at the next start', async () => {
    await launchApp()
    write(path.join(installDir, 'dist', 'entry.js'), '// already here')
    installPackages = vi.fn()
    await launchApp()
    expect(installPackages).not.toHaveBeenCalled()
    expect(fs.readFileSync(path.join(installDir, 'dist', 'entry.js'), 'utf8')).toBe('// already here')
    expect(states).toEqual(['ready'])
  })

  it('reports a failed first setup, and can try again', async () => {
    const works = installPackages
    installPackages = async () => { throw new Error('no internet') }
    await expect(launchApp()).rejects.toThrow('no internet')
    expect(bundle.getSetupState()).toBe('failed')
    installPackages = works
    await bundle.ensureInstalled()
    expect(bundle.getSetupState()).toBe('ready')
  })
})

describe('updating the bundled OpenClaw', () => {
  beforeEach(async () => {
    await launchApp()
    write(path.join(installDir, 'dist', 'removed-upstream.js'), '// orphan')
    ship('2')
  })

  it('replaces the earlier version completely', async () => {
    await launchApp()
    expect(installedCommit()).toBe('2')
    expect(installed('dist/removed-upstream.js')).toBe(false)
    expect(fs.readdirSync(path.dirname(installDir))).toEqual(['app'])
  })

  it('also updates when only the build is new, not the package list', async () => {
    write(path.join(resourceDir, 'package.json'), fs.readFileSync(path.join(installDir, 'package.json'), 'utf8'))
    await launchApp()
    expect(installedCommit()).toBe('2')
  })

  it('goes on with the earlier version when the new one cannot be set up', async () => {
    installPackages = async () => { throw new Error('no internet') }
    await launchApp()
    expect(installedCommit()).toBe('1')
    expect(installed('node_modules/zod/index.js')).toBe(true)
    expect(states).toEqual(['installing', 'postponed'])
  })

  it('saves the data with the earlier version, once the new one is complete', async () => {
    let seen = ''
    saveData = async (version) => {
      seen = `${version} with ${installedCommit()} in place`
      return null
    }
    await launchApp()
    expect(seen).toBe('2026.1 with 1 in place')
    expect(states).toEqual(['installing', 'backingUp', 'ready'])
  })

  it('does not replace the earlier version when the data could not be saved', async () => {
    saveData = async () => { throw new Error('disk full') }
    await launchApp()
    expect(installedCommit()).toBe('1')
    expect(bundle.getSetupState()).toBe('postponed')
  })

  it('recovers when the app was ended between taking the old version away and placing the new one', async () => {
    fs.renameSync(installDir, `${installDir}.previous`)
    installPackages = async () => { throw new Error('no internet') }
    await launchApp()
    expect(installedCommit()).toBe('1')
  })
})

describe('an update that has not started yet', () => {
  const folders = () => fs.readdirSync(path.dirname(installDir)).sort()

  beforeEach(async () => {
    await launchApp()
    saveData = async (version) => `copy-of-${version}`
    ship('2')
    await launchApp()
  })

  it('keeps the earlier version until the new one has started', async () => {
    await launchApp()
    expect(folders()).toEqual(['app', 'app.previous'])
    expect(bundle.isUnproven()).toBe(true)

    await bundle.keepUpdate()
    expect(folders()).toEqual(['app'])
    expect(bundle.isUnproven()).toBe(false)
    expect(installedCommit()).toBe('2')
  })

  it('goes back to the earlier version and its data, and does not try the same update again', async () => {
    const node = bundle.getNodeBinary()
    fs.rmSync(node)
    fs.symlinkSync(process.execPath, node)
    const restored: string[] = []
    await bundle.goBack(async (run, copy) => { restored.push(copy, (await run([])).trim()) })
    expect(restored).toEqual(['copy-of-2026.1', 'OpenClaw 1'])
    expect(installedCommit()).toBe('1')
    expect(folders()).toEqual(['app'])

    installPackages = vi.fn()
    await launchApp()
    expect(installPackages).not.toHaveBeenCalled()
    expect(states).toEqual(['wentBack'])
    expect(bundle.isUnproven()).toBe(false)
  })

  it('takes the next update after it went back', async () => {
    await bundle.goBack(async () => {})
    ship('3')
    await launchApp()
    expect(installedCommit()).toBe('3')
    expect(states).toEqual(['installing', 'backingUp', 'ready'])
  })

  it('keeps the new version when the data cannot be put back, because the earlier one could not read it', async () => {
    await expect(bundle.goBack(async () => { throw new Error('disk full') })).rejects.toThrow('disk full')
    expect(installedCommit()).toBe('2')
    expect(bundle.isUnproven()).toBe(true)
  })

  it('goes back to the version that worked when a second update comes before the first has started', async () => {
    ship('3')
    await launchApp()
    expect(installedCommit()).toBe('3')
    let copy = ''
    await bundle.goBack(async (_run, id) => { copy = id })
    expect(copy).toBe('copy-of-2026.1')
    expect(installedCommit()).toBe('1')
  })

  it('does not keep a version it could not go back to, because no data was saved', async () => {
    await bundle.keepUpdate()
    saveData = async () => null
    ship('3')
    await launchApp()
    expect(folders()).toEqual(['app'])
    expect(bundle.isUnproven()).toBe(false)
  })
})
