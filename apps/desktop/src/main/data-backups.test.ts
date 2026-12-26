import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { DataBackups, NotEnoughSpaceError } from './data-backups'

let dir: string
let state: string
let backups: DataBackups

const write = (file: string, body: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, body)
}
const read = (relative: string) => fs.readFileSync(path.join(state, relative), 'utf8')
const has = (relative: string) => fs.existsSync(path.join(state, relative))

/** Stands in for `openclaw backup`: an "archive" is a folder with the same inner layout. */
const openclaw = async (args: string[]) => {
  const valueOf = (flag: string) => args[args.indexOf(flag) + 1]
  if (args[1] === 'create') {
    const omitted = [path.join(state, 'npm'), path.join(state, 'extensions', 'demo', 'node_modules')]
    const payload = path.join(valueOf('--output'), 'root', 'payload', 'state')
    fs.cpSync(state, payload, {
      recursive: true,
      filter: (file) => ![...omitted, path.join(state, 'workspace'), path.join(state, 'notes')].includes(file),
    })
    write(path.join(valueOf('--output'), 'root', 'manifest.json'), JSON.stringify({
      assets: [{ kind: 'state', sourcePath: state, archivePath: 'root/payload/state' }],
      skipped: [
        ...omitted.map((sourcePath) => ({ kind: 'managed state', sourcePath, reason: 'regenerable' })),
        { kind: 'agent', sourcePath: path.join(state, 'agents'), reason: 'covered' },
      ],
    }))
  } else {
    fs.cpSync(args[2], valueOf('--target'), { recursive: true })
  }
}
const failing = async () => { throw new Error('openclaw exited with 1') }

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'data-backups-'))
  state = path.join(dir, 'state')
  backups = new DataBackups(state, path.join(dir, 'backups'))
  write(path.join(state, 'openclaw.json'), JSON.stringify({ agents: { defaults: { workspace: path.join(state, 'notes') } } }))
  write(path.join(state, 'state', 'openclaw.sqlite'), 'old data')
  write(path.join(state, 'workspace', 'NOTES.md'), 'first')
  write(path.join(state, 'notes', 'plan.md'), 'first')
  write(path.join(state, 'npm', 'plugin', 'index.js'), 'plugin')
  write(path.join(state, 'extensions', 'demo', 'package.json'), '{}')
  write(path.join(state, 'extensions', 'demo', 'node_modules', 'dep', 'index.js'), 'dep')
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('saving a copy', () => {
  it('lists what it saved, newest first, and keeps the last two', async () => {
    for (const [version, day] of [['2026.12.1', 1], ['2026.12.9', 9], ['2026.12.21', 21]] as const) {
      await backups.create(openclaw, version, new Date(Date.UTC(2026, 11, day)))
    }
    expect(backups.list().map(({ version, createdAt }) => [version, createdAt])).toEqual([
      ['2026.12.21', '2026-12-21T00:00:00.000Z'],
      ['2026.12.9', '2026-12-09T00:00:00.000Z'],
    ])
  })

  it('never removes files it did not make', async () => {
    write(path.join(dir, 'backups', 'mine.tar.gz'), 'x')
    for (const day of [1, 2, 3]) await backups.create(openclaw, '1', new Date(Date.UTC(2026, 11, day)))
    expect(fs.existsSync(path.join(dir, 'backups', 'mine.tar.gz'))).toBe(true)
  })

  it('keeps the earlier copies when a new one fails', async () => {
    await backups.create(openclaw, '1', new Date(Date.UTC(2026, 11, 1)))
    await expect(backups.create(failing, '2', new Date(Date.UTC(2026, 11, 2)))).rejects.toThrow('exited with 1')
    expect(backups.list().map(({ version }) => version)).toEqual(['1'])
  })

  it('does not start without enough free space', async () => {
    const full = new DataBackups(state, path.join(dir, 'backups'), () => 1024)
    await expect(full.create(openclaw, '1')).rejects.toThrow(NotEnoughSpaceError)
    expect(full.list()).toEqual([])
  })

  it('does nothing before OpenClaw has any data', async () => {
    fs.rmSync(state, { recursive: true })
    expect(await backups.create(failing, '1')).toBeNull()
  })
})

describe('going back to a copy', () => {
  const updateAfterwards = () => {
    write(path.join(state, 'state', 'openclaw.sqlite'), 'new data')
    write(path.join(state, 'state', 'openclaw.sqlite-wal'), 'new writes')
    write(path.join(state, 'workspace', 'NOTES.md'), 'second')
    write(path.join(state, 'notes', 'plan.md'), 'second')
  }

  it('brings back the data and leaves documents and plugins as they are', async () => {
    const copy = await backups.create(openclaw, '1')
    updateAfterwards()
    await backups.restore(openclaw, copy!.id)

    expect(read('state/openclaw.sqlite')).toBe('old data')
    expect(has('state/openclaw.sqlite-wal')).toBe(false)
    expect(read('workspace/NOTES.md')).toBe('second')
    expect(read('notes/plan.md')).toBe('second')
    expect(has('npm/plugin/index.js')).toBe(true)
    expect(has('extensions/demo/node_modules/dep/index.js')).toBe(true)
  })

  it('puts the replaced data aside, so that this can be undone too', async () => {
    const copy = await backups.create(openclaw, '1')
    updateAfterwards()
    await backups.restore(openclaw, copy!.id)
    expect(fs.readFileSync(path.join(`${state}.before-restore`, 'state', 'openclaw.sqlite'), 'utf8')).toBe('new data')
    expect(fs.readdirSync(dir).sort()).toEqual(['backups', 'state', 'state.before-restore'])
  })

  it('changes nothing when the copy cannot be read', async () => {
    const copy = await backups.create(openclaw, '1')
    updateAfterwards()
    await expect(backups.restore(failing, copy!.id)).rejects.toThrow('exited with 1')
    expect(read('state/openclaw.sqlite')).toBe('new data')
    expect(fs.readdirSync(dir).sort()).toEqual(['backups', 'state'])
  })

  it('puts everything back when it is interrupted halfway', async () => {
    const copy = await backups.create(openclaw, '1')
    updateAfterwards()
    // The archive says it holds the state, but the folder is not there.
    const broken = async (args: string[]) => {
      await openclaw(args)
      fs.rmSync(path.join(args[args.indexOf('--target') + 1], 'root', 'payload', 'state'), { recursive: true })
    }
    await expect(backups.restore(broken, copy!.id)).rejects.toThrow()
    expect(read('state/openclaw.sqlite')).toBe('new data')
    expect(read('workspace/NOTES.md')).toBe('second')
  })

  it('accepts only its own copies', async () => {
    await expect(backups.restore(openclaw, '../../elsewhere')).rejects.toThrow()
  })
})
