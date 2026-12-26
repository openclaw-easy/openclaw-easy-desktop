import * as fs from 'fs'
import * as path from 'path'
import type { DataBackup } from '../shared/dataBackup'

/** Run one `openclaw` command to its end; rejects when it fails. */
export type RunOpenClaw = (args: string[]) => Promise<unknown>


export class NotEnoughSpaceError extends Error {}

interface Manifest {
  assets: Array<{ kind: string; sourcePath: string; archivePath: string }>
  skipped: Array<{ sourcePath: string; reason: string }>
}

const KEEP = 2
const FREE_SPACE_RESERVE = 512 * 1024 * 1024
const NAME = /^openclaw-(.+)-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})Z\.tar\.gz$/

/** Folders OpenClaw's backup leaves out: they can be large, and none of them is saved data. */
const NOT_BACKED_UP = /^(node_modules|npm|npm-runtime|plugin-runtime-deps|tools|git|dev|tmp|\.pnpm-store|workspace(-.+)?)$/

function sizeOf(dir: string): number {
  let bytes = 0
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!NOT_BACKED_UP.test(entry.name)) bytes += sizeOf(path.join(dir, entry.name))
    } else if (entry.isFile()) {
      bytes += fs.statSync(path.join(dir, entry.name), { throwIfNoEntry: false })?.size ?? 0
    }
  }
  return bytes
}

const freeBytesAt = (dir: string): number => {
  const { bavail, bsize } = fs.statfsSync(dir)
  return bavail * bsize
}

/**
 * Copies of the user's OpenClaw data, made before an app update changes it.
 *
 * OpenClaw's own `backup` command does the work: it copies live databases safely,
 * checks the archive, and gives it its final name only when it is complete. It never
 * restores over existing data, so putting a copy in place is done here.
 */
export class DataBackups {
  constructor(
    private readonly stateDir: string,
    private readonly backupDir: string,
    private readonly freeBytes: (dir: string) => number = freeBytesAt,
  ) {}

  /** Newest first. */
  list(): DataBackup[] {
    if (!fs.existsSync(this.backupDir)) return []
    return fs.readdirSync(this.backupDir)
      .flatMap((id) => {
        const match = NAME.exec(id)
        if (!match) return []
        const [, version, day, hours, minutes, seconds] = match
        return [{ id, version, createdAt: `${day}T${hours}:${minutes}:${seconds}.000Z` }]
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  /** Returns null when there is no data yet. */
  async create(run: RunOpenClaw, version: string, now = new Date()): Promise<DataBackup | null> {
    if (!fs.existsSync(this.stateDir)) return null
    fs.mkdirSync(this.backupDir, { recursive: true, mode: 0o700 })
    // The command keeps uncompressed copies of the databases next to the archive for a while.
    const needed = 2 * sizeOf(this.stateDir) + FREE_SPACE_RESERVE
    if (this.freeBytes(this.backupDir) < needed) {
      throw new NotEnoughSpaceError(`A copy of the data needs ${Math.ceil(needed / 1024 ** 2)} MB of free space`)
    }
    const id = `openclaw-${version}-${now.toISOString().replace(/\.\d+Z$/, 'Z').replaceAll(':', '-')}.tar.gz`
    await run(['backup', 'create', '--output', path.join(this.backupDir, id), '--verify', '--no-include-workspace'])
    const [created, ...older] = this.list()
    if (created?.id !== id) throw new Error('OpenClaw reported a backup but did not write it')
    for (const old of older.slice(KEEP - 1)) fs.rmSync(path.join(this.backupDir, old.id), { force: true, recursive: true })
    return created
  }

  /**
   * Put a copy in place. The Gateway must be stopped. The data it replaces is kept
   * in one folder next to it, and is put back if anything goes wrong.
   */
  async restore(run: RunOpenClaw, id: string): Promise<void> {
    if (!this.list().some((backup) => backup.id === id)) throw new Error('This copy no longer exists')
    const unpacked = `${this.stateDir}.restoring`
    const aside = `${this.stateDir}.before-restore`
    const undo: Array<() => void> = []
    const move = (from: string, to: string) => {
      fs.mkdirSync(path.dirname(to), { recursive: true })
      fs.renameSync(from, to)
      undo.unshift(() => fs.renameSync(to, from))
    }

    fs.rmSync(unpacked, { recursive: true, force: true })
    try {
      await run(['backup', 'restore', path.join(this.backupDir, id), '--target', unpacked])
      const [root] = fs.readdirSync(unpacked)
      const manifest: Manifest = JSON.parse(fs.readFileSync(path.join(unpacked, root, 'manifest.json'), 'utf8'))
      const state = manifest.assets.find(({ kind }) => kind === 'state')
      const restored = state && path.join(unpacked, state.archivePath)
      if (!restored || !fs.existsSync(restored)) throw new Error('This copy does not contain the OpenClaw data')
      const untouched = this.pathsToKeep(manifest, state.sourcePath)

      fs.rmSync(aside, { recursive: true, force: true })
      if (fs.existsSync(this.stateDir)) move(this.stateDir, aside)
      move(restored, this.stateDir)
      for (const relative of untouched) {
        const [from, to] = [path.join(aside, relative), path.join(this.stateDir, relative)]
        if (fs.existsSync(from) && !fs.existsSync(to)) move(from, to)
      }
    } catch (error) {
      for (const step of undo) step()
      throw error
    } finally {
      fs.rmSync(unpacked, { recursive: true, force: true })
    }
  }

  /**
   * What the archive leaves out, relative to the data folder: installed plugins, and
   * the workspaces with the user's own documents. Anything else that is missing from
   * the archive was made later, and must not end up next to older databases.
   */
  private pathsToKeep(manifest: Manifest, archivedFrom: string): string[] {
    const workspaces = fs.existsSync(this.stateDir)
      ? fs.readdirSync(this.stateDir).filter((name) => /^workspace(-.+)?$/.test(name))
      : []
    const leftOut = manifest.skipped.filter(({ reason }) => reason === 'regenerable')
    return [
      ...workspaces,
      ...leftOut.map(({ sourcePath }) => path.relative(archivedFrom, sourcePath)),
      ...this.configuredWorkspaces().map((workspace) => path.relative(this.stateDir, workspace)),
    ].filter((relative) => relative && !relative.startsWith('..') && !path.isAbsolute(relative))
  }

  private configuredWorkspaces(): string[] {
    try {
      const { agents } = JSON.parse(fs.readFileSync(path.join(this.stateDir, 'openclaw.json'), 'utf8'))
      return [agents?.defaults, ...Object.values(agents?.entries ?? {}), ...(agents?.list ?? [])]
        .map((agent: any) => agent?.workspace)
        .filter((workspace): workspace is string => typeof workspace === 'string')
    } catch {
      return []
    }
  }
}
