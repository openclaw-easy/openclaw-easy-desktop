import * as path from 'path'
import * as fs from 'fs'
import * as os from 'os'
import { execFile, spawn } from 'child_process'
import { promisify } from 'util'
import type { SetupState } from '../shared/assistantStatus'

export type BundleLogger = (msg: string) => void

const BACKUP_LIMIT_MS = 15 * 60 * 1000

/** In the earlier version's folder: the copy of the data that belongs to it. */
const DATA_COPY = 'easy-data-copy'
/** In the installed version's folder: the build that did not start, so that it is not tried again. */
const REFUSED_BUILD = 'easy-refused-build'

/** On Windows a virus scanner can hold on to new files for a moment. */
async function renameWhenFree(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return fs.renameSync(from, to)
    } catch (error) {
      if (attempt === 10) throw error
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  }
}

/**
 * Owns the bundled OpenClaw runtime under ~/.openclaw-easy/app.
 *
 * Every code path that needs to spawn the bundled openclaw (gateway start,
 * onboarding terminal, command executor) goes through ensureInstalled() so
 * the bundle is extracted on first use — not only when the gateway happens
 * to start. ensureInstalled() is idempotent and single-flight: concurrent
 * callers share the same install promise.
 */
export class OpenClawBundle {
  private installPromise: Promise<void> | null = null
  private setupState: SetupState = 'idle'
  /** Told about every change, so the start screen can show progress and failure. */
  onSetupState: ((state: SetupState) => void) | null = null
  /**
   * Runs when a new version is ready to take the place of `version`, which is still
   * installed. If it fails, the earlier version stays, and the next app start tries again.
   * Returns the copy of the data it saved: a newer version changes the data for good, so
   * there is no way back to `version` without one.
   */
  beforeReplace: ((version: string) => Promise<string | null>) | null = null

  constructor(
    private readonly resourcesPath: string,
    private readonly homeDir = os.homedir(),
    private readonly installPackages = (dir: string, log: BundleLogger) => this.runBunInstall(dir, log),
  ) {}

  getSetupState(): SetupState {
    return this.setupState
  }

  private setSetupState(state: SetupState): void {
    if (this.setupState === state) return
    this.setupState = state
    this.onSetupState?.(state)
  }

  getResourceDir(): string {
    return path.join(this.resourcesPath, 'openclaw')
  }

  getEasyHome(): string {
    return path.join(this.homeDir, '.openclaw-easy')
  }

  getInstallDir(): string {
    return path.join(this.getEasyHome(), 'app')
  }

  getOpenClawMjs(): string {
    return path.join(this.getInstallDir(), 'openclaw.mjs')
  }

  getBunBinary(): string {
    const isWindows = process.platform === 'win32'
    const name = isWindows
      ? 'bun-windows.exe'
      : `bun-${process.arch === 'arm64' ? 'arm64' : 'x64'}`
    return path.join(this.resourcesPath, 'bun', name)
  }

  // Bundled Node runtime used to RUN openclaw (gateway + CLI). openclaw needs
  // `node:sqlite` (Node 22.5+/24+) for health-state/agent writes; bun does not
  // provide it (verified bun 1.3.x throws "No such built-in module:
  // node:sqlite"), so running openclaw under bun fails commands like
  // `agents add`. Bun is kept ONLY as the dependency installer (`bun install`
  // below); the run path uses this Node binary.
  getNodeBinary(): string {
    const isWindows = process.platform === 'win32'
    const name = isWindows
      ? 'node-windows.exe'
      : `node-${process.arch === 'arm64' ? 'arm64' : 'x64'}`
    return path.join(this.resourcesPath, 'node', name)
  }

  private getPreviousDir(): string {
    return `${this.getInstallDir()}.previous`
  }

  /** True from an update until its first successful start, while there is a way back. */
  isUnproven(): boolean {
    return fs.existsSync(path.join(this.getPreviousDir(), DATA_COPY))
  }

  isReady(): boolean {
    const dir = this.getInstallDir()
    return (
      fs.existsSync(path.join(dir, 'openclaw.mjs')) &&
      fs.existsSync(path.join(dir, 'node_modules'))
    )
  }

  async ensureInstalled(onLog?: BundleLogger): Promise<void> {
    if (this.installPromise) return this.installPromise
    const promise = this.doEnsureInstalled(onLog)
    this.installPromise = promise
    try {
      await promise
    } catch (err) {
      this.installPromise = null
      this.setSetupState('failed')
      throw err
    }
  }

  private async doEnsureInstalled(log: BundleLogger = () => {}): Promise<void> {
    for (const needed of [this.getResourceDir(), this.getBunBinary(), this.getNodeBinary()]) {
      if (!fs.existsSync(needed)) throw new Error(`Missing in the app: ${needed}`)
    }
    const installDir = this.getInstallDir()
    const next = `${installDir}.next`
    const previous = this.getPreviousDir()

    // The app was ended between the two renames of an update, or of going back.
    if (!fs.existsSync(installDir) && fs.existsSync(previous)) fs.renameSync(previous, installDir)
    await this.removeUnused()
    if (this.isReady()) {
      const shipped = this.buildOf(this.getResourceDir())
      if (this.buildOf(installDir) === shipped) return this.setSetupState('ready')
      if (this.refusedBuild() === shipped) return this.setSetupState('wentBack')
    }

    const updating = this.isReady()
    this.setSetupState('installing')
    log(updating ? '📦 Updating OpenClaw…' : '📦 Setting up OpenClaw (first launch, about a minute)…')
    try {
      fs.rmSync(next, { recursive: true, force: true })
      // Everything the app ships. A list of parts here would fall behind the build.
      await fs.promises.cp(this.getResourceDir(), next, { recursive: true })
      log('📥 Installing OpenClaw dependencies…')
      await this.installPackages(next, log)

      if (this.isUnproven()) {
        // The version in place never started, so the one before it stays the way back.
        fs.rmSync(installDir, { recursive: true, force: true })
      } else {
        if (updating && this.beforeReplace) {
          this.setSetupState('backingUp')
          const copy = await this.beforeReplace(this.installedVersion())
          if (copy) fs.writeFileSync(path.join(installDir, DATA_COPY), copy)
        }
        if (fs.existsSync(installDir)) await renameWhenFree(installDir, previous)
      }
      await renameWhenFree(next, installDir)
      log('✅ OpenClaw runtime ready')
      this.setSetupState('ready')
    } catch (error) {
      if (!fs.existsSync(installDir) && fs.existsSync(previous)) fs.renameSync(previous, installDir)
      if (!updating) throw error
      const reason = error instanceof Error ? error.message : String(error)
      console.error(`[OpenClawBundle] Going on with OpenClaw ${this.installedVersion()}, the update failed: ${reason}`)
      log(`⚠️ OpenClaw was not updated, using the earlier version: ${reason}`)
      this.setSetupState('postponed')
    } finally {
      await this.removeUnused()
    }
  }

  /** A half finished installation, and an earlier version there is no way back to. */
  private async removeUnused(): Promise<void> {
    const unused = [`${this.getInstallDir()}.next`, ...(this.isUnproven() ? [] : [this.getPreviousDir()])]
    for (const dir of unused) await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {})
  }

  /** The assistant runs: the earlier version, several hundred megabytes, is no longer needed. */
  async keepUpdate(): Promise<void> {
    await this.installPromise?.catch(() => {})
    fs.rmSync(path.join(this.getPreviousDir(), DATA_COPY), { force: true })
    await this.removeUnused()
  }

  /**
   * The new version does not start: put the earlier one back, with the data it can read.
   * `restoreData` comes first and gets the earlier version to run, so that when anything
   * fails here, the new version and its data still belong together.
   */
  async goBack(restoreData: (run: (args: string[]) => Promise<string>, copy: string) => Promise<void>): Promise<void> {
    const [installDir, previous] = [this.getInstallDir(), this.getPreviousDir()]
    const copy = fs.readFileSync(path.join(previous, DATA_COPY), 'utf8')
    await restoreData((args) => this.run(args, previous), copy)
    fs.writeFileSync(path.join(previous, REFUSED_BUILD), this.buildOf(installDir))
    await renameWhenFree(installDir, `${installDir}.next`)
    await renameWhenFree(previous, installDir)
    fs.rmSync(path.join(installDir, DATA_COPY), { force: true })
    await this.removeUnused()
    this.setSetupState('wentBack')
  }

  private refusedBuild(): string | null {
    const file = path.join(this.getInstallDir(), REFUSED_BUILD)
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
  }

  /** Identifies one build of the payload; two builds can share a version and a package list. */
  private buildOf(dir: string): string {
    return ['bundle-stamp.json', 'package.json']
      .map((name) => path.join(dir, name))
      .map((file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''))
      .join()
  }

  private installedVersion(): string {
    return JSON.parse(fs.readFileSync(path.join(this.getInstallDir(), 'package.json'), 'utf8')).version
  }

  /** Run a data command, such as `backup`, with the OpenClaw that is installed now. */
  async run(args: string[], dir = this.getInstallDir()): Promise<string> {
    const { stdout } = await promisify(execFile)(this.getNodeBinary(), [path.join(dir, 'openclaw.mjs'), ...args], {
      cwd: dir,
      timeout: BACKUP_LIMIT_MS,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    })
    return stdout
  }

  private runBunInstall(installDir: string, log: BundleLogger): Promise<void> {
    return new Promise((resolve, reject) => {
      const isWindows = process.platform === 'win32'
      const proc = spawn(this.getBunBinary(), ['install', '--production', '--ignore-scripts', '--frozen-lockfile'], {
        cwd: installDir,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, HOME: this.getEasyHome() },
        windowsHide: isWindows,
      })
      const timeout = setTimeout(() => {
        proc.kill()
        reject(new Error('bun install timed out after 3 minutes'))
      }, 3 * 60 * 1000)
      // Keep the tail of stderr: a bare exit code is undiagnosable after the
      // fact, and this install failing is what leaves the runtime unusable.
      const errTail: string[] = []
      proc.stdout?.on('data', (d: Buffer) => {
        const t = d.toString().trim()
        if (t) log(`  ${t}`)
      })
      proc.stderr?.on('data', (d: Buffer) => {
        const t = d.toString().trim()
        if (!t) return
        errTail.push(t)
        if (errTail.length > 10) errTail.shift()
        if (!t.includes('warn')) log(`  ${t}`)
      })
      proc.on('exit', (code) => {
        clearTimeout(timeout)
        if (code === 0) resolve()
        else {
          const detail = errTail.join('\n').trim()
          reject(new Error(`bun install exited with code ${code}${detail ? `:\n${detail}` : ''}`))
        }
      })
      proc.on('error', (err) => { clearTimeout(timeout); reject(err) })
    })
  }
}

let sharedBundle: OpenClawBundle | null = null

/**
 * Single shared bundle instance so that single-flight install is honored
 * across the gateway process manager, the onboarding terminal handler, and
 * any other consumer that spawns the bundled openclaw.
 */
export function getOpenClawBundle(): OpenClawBundle {
  if (!sharedBundle) {
    sharedBundle = new OpenClawBundle(process.resourcesPath)
  }
  return sharedBundle
}
