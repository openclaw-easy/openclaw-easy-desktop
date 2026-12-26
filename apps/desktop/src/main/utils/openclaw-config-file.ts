import * as fs from 'fs'
import * as path from 'path'
import { isDeepStrictEqual } from 'util'
import { parseJson5 } from './json5'

/**
 * Reads and changes `openclaw.json` the way upstream does: JSON5 with
 * `$include` (upstream src/config/includes.ts). The app may not have written
 * this file, so a change touches only the keys that differ, in the file that
 * owns them, and anything that cannot be written faithfully is refused.
 */

const INCLUDE = '$include'
const MAX_INCLUDE_DEPTH = 10

type Json = any

/** The settings, or a file they include, exist but cannot be understood. Nothing may be written. */
export class ConfigReadError extends Error {
  constructor(readonly filePath: string, readonly reason: string) {
    super(`Cannot read ${filePath}: ${reason}`)
    this.name = 'ConfigReadError'
  }
}

/** The setting lives in an included file that cannot be changed without altering other settings. */
export class ConfigIncludeWriteError extends Error {
  constructor(readonly filePath: string, readonly settingPath: string) {
    super(`"${settingPath}" is set in ${filePath}, which has to be edited by hand`)
    this.name = 'ConfigIncludeWriteError'
  }
}

export interface ConfigChange {
  path: string[]
  /** `undefined` removes the key. */
  value?: unknown
}

function isObject(value: unknown): value is Record<string, Json> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function containsInclude(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsInclude)
  if (!isObject(value)) return false
  return INCLUDE in value || Object.values(value).some(containsInclude)
}

/** Upstream merge rules for includes: objects merge, arrays append, later wins. */
function merge(base: unknown, override: unknown): unknown {
  if (Array.isArray(base) && Array.isArray(override)) return [...base, ...override]
  if (!isObject(base) || !isObject(override)) return override
  const out: Record<string, Json> = { ...base }
  for (const [key, value] of Object.entries(override)) {
    if (key === '__proto__') continue
    out[key] = key in out ? merge(out[key], value) : value
  }
  return out
}

/** The smallest set of key changes that turns `before` into `after`. Arrays count as one value. */
export function diffConfig(before: unknown, after: unknown, at: string[] = []): ConfigChange[] {
  if (!isObject(before) || !isObject(after)) {
    return isDeepStrictEqual(before, after) ? [] : [{ path: at, value: after }]
  }
  const changes: ConfigChange[] = []
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!(key in after)) changes.push({ path: [...at, key] })
    else if (!(key in before)) changes.push({ path: [...at, key], value: after[key] })
    else changes.push(...diffConfig(before[key], after[key], [...at, key]))
  }
  return changes
}

/** `current` without the step from `before` to `after`. What was changed since then stays. */
export function revertConfig(current: unknown, before: unknown, after: unknown): unknown {
  if (isDeepStrictEqual(current, after)) return before
  if (!isObject(current) || !isObject(after) || (before !== undefined && !isObject(before))) return current
  const out = { ...current }
  for (const key of new Set([...Object.keys(before ?? {}), ...Object.keys(after)])) {
    if (isDeepStrictEqual(before?.[key], after[key])) continue
    assign(out, key, revertConfig(current[key], before?.[key], after[key]))
  }
  return before === undefined && Object.keys(out).length === 0 ? undefined : out
}

function assign(node: Record<string, Json>, key: string, value: unknown): void {
  if (value === undefined) delete node[key]
  else node[key] = value
}

/** One read of `openclaw.json` and the files it includes. */
export class ConfigFiles {
  private readonly files = new Map<string, { tree: Json; raw: string | null }>()

  constructor(private readonly configPath: string) {}

  /** The settings as the Gateway sees them, with every include filled in. */
  resolve(): Json {
    const resolved = this.expand(this.open(this.configPath).tree, [this.configPath])
    if (!isObject(resolved)) throw new ConfigReadError(this.configPath, 'the file does not contain settings')
    return resolved
  }

  /** The file as it was read, or null when it did not exist. */
  raw(file: string): string | null {
    return this.open(file).raw
  }

  /**
   * Applies `changes` and returns the new content of each file that must be
   * written. Throws instead of returning a result that would read differently.
   */
  apply(changes: ConfigChange[]): Map<string, Json> {
    const expected = structuredClone(this.resolve())
    const dirty = new Map<string, Json>()
    for (const change of changes) {
      setIn(expected, change)
      const file = this.applyOne(change)
      dirty.set(file, this.open(file).tree)
    }
    const actual = this.resolve()
    if (!isDeepStrictEqual(actual, expected)) {
      const wrong = diffConfig(actual, expected)[0]
      throw new ConfigIncludeWriteError(this.includeOwner(wrong.path), wrong.path.join('.'))
    }
    return dirty
  }

  private open(file: string): { tree: Json; raw: string | null } {
    const cached = this.files.get(file)
    if (cached) return cached
    let raw: string | null = null
    try {
      raw = fs.readFileSync(file, 'utf8')
    } catch (error: any) {
      const isMissingRoot = error?.code === 'ENOENT' && file === this.configPath
      if (!isMissingRoot) throw new ConfigReadError(file, error?.code === 'ENOENT' ? 'the file is missing' : error?.message)
    }
    let tree: Json = {}
    if (raw !== null) {
      try {
        tree = parseConfigText(raw)
      } catch (error: any) {
        throw new ConfigReadError(file, error?.message)
      }
    }
    const opened = { tree, raw }
    this.files.set(file, opened)
    return opened
  }

  private includeTargets(node: Record<string, Json>, from: string): string[] {
    const value = node[INCLUDE]
    const targets = Array.isArray(value) ? value : [value]
    if (!targets.every((target) => typeof target === 'string')) {
      throw new ConfigReadError(from, '"$include" must name one file or a list of files')
    }
    return targets.map((target) => path.resolve(path.dirname(from), target))
  }

  private expand(value: Json, chain: string[]): Json {
    const file = chain[chain.length - 1]
    if (Array.isArray(value)) return value.map((item) => this.expand(item, chain))
    if (!isObject(value)) return value

    const own: Record<string, Json> = {}
    for (const [key, entry] of Object.entries(value)) {
      if (key !== INCLUDE && key !== '__proto__') own[key] = this.expand(entry, chain)
    }
    if (!(INCLUDE in value)) return own

    const parts = this.includeTargets(value, file).map((target) => {
      if (chain.includes(target)) throw new ConfigReadError(file, `"${path.basename(target)}" includes itself`)
      if (chain.length > MAX_INCLUDE_DEPTH) throw new ConfigReadError(file, 'too many nested includes')
      return this.expand(this.open(target).tree, [...chain, target])
    })
    const included = Array.isArray(value[INCLUDE]) ? parts.reduce(merge, {}) : parts[0]
    if (Object.keys(own).length === 0) return included
    if (!isObject(included)) throw new ConfigReadError(file, 'an include next to other settings must contain settings')
    return merge(included, own)
  }

  /** Writes one change into the file that owns the key, following single-file includes. */
  private applyOne({ path: keys, value }: ConfigChange): string {
    const setting = keys.join('.')
    let file = this.configPath
    let node = this.open(file).tree
    keys.forEach((key, index) => {
      while (INCLUDE in node && !(key in node)) {
        const targets = this.includeTargets(node, file)
        if (targets.length !== 1 || !this.isInsideConfigDir(targets[0])) {
          throw new ConfigIncludeWriteError(targets[targets.length - 1], setting)
        }
        file = targets[0]
        node = this.open(file).tree
      }
      if (index < keys.length - 1) {
        if (!isObject(node[key])) node[key] = {}
        node = node[key]
        return
      }
      if (value !== undefined && containsInclude(node[key])) {
        throw new ConfigIncludeWriteError(file, setting)
      }
      assign(node, key, structuredClone(value))
    })
    return file
  }

  private isInsideConfigDir(file: string): boolean {
    const real = (target: string) => fs.realpathSync.native(target)
    const relative = path.relative(real(path.dirname(this.configPath)), real(file))
    return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
  }

  /** The include file to name when a change to `keys` cannot be written. */
  private includeOwner(keys: string[]): string {
    let file = this.configPath
    let node = this.open(file).tree
    for (const key of keys) {
      if (!isObject(node)) break
      if (INCLUDE in node) {
        const targets = this.includeTargets(node, file)
        file = targets[targets.length - 1]
        if (!(key in node)) node = this.open(file).tree
      }
      node = isObject(node) ? node[key] : undefined
    }
    return file
  }
}

function setIn(root: Json, { path: keys, value }: ConfigChange): void {
  let node = root
  for (const key of keys.slice(0, -1)) {
    if (!isObject(node[key])) node[key] = {}
    node = node[key]
  }
  assign(node, keys[keys.length - 1], structuredClone(value))
}

export function isStrictJson(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

function parseConfigText(text: string): Json {
  try {
    return JSON.parse(text)
  } catch {
    return parseJson5(text)
  }
}

/** Read-only view for callers outside ConfigManager. A missing file reads as `{}`. */
export function readOpenClawConfig(configPath: string): Json {
  return new ConfigFiles(configPath).resolve()
}

const ENV_TEMPLATE = /^\$\{([A-Z][A-Z0-9_]*)\}$/

/**
 * The text of a secret setting, which may also be a reference (upstream
 * SecretInputSchema). Undefined when only the Gateway can look it up.
 */
export function readSecretText(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const name = ENV_TEMPLATE.exec(value.trim())?.[1]
    return (name ? process.env[name] : value) || undefined
  }
  if (isObject(value) && value.source === 'env' && typeof value.id === 'string') return process.env[value.id] || undefined
  return undefined
}

/** What a client has to send to a Gateway with this config: its token, or its password. */
export function readGatewaySecret(config: Json): string | undefined {
  const auth = config?.gateway?.auth
  const usesPassword = auth?.mode === 'password' || (auth?.mode === undefined && !auth?.token)
  return readSecretText(usesPassword ? auth?.password : auth?.token)
}
