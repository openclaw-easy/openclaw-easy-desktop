import type { GatewayRequest } from '../stores/gatewayStore'

export interface PluginRow {
  id: string
  name: string
  description: string
  version?: string
  enabled: boolean
  state: 'enabled' | 'disabled' | 'needs-setup' | 'error'
  builtIn: boolean
  removable: boolean
  connectsChatApp: boolean
  /** Where the Gateway finds it in the catalog. Only for plugins that OpenClaw makes and the user added. */
  updateFrom?: string
  error?: string
}

export interface Plugins {
  installed: PluginRow[]
  /** In OpenClaw's own catalog, but not on this computer. */
  official: Array<{ id: string; name: string; description: string }>
}

/** Most changes work at once. The Gateway says when one of them does not. */
export interface PluginChange {
  needsRestart: boolean
}

/** Installing downloads files, and switching a plugin reloads parts of the assistant. */
const SLOW = { timeoutMs: 5 * 60_000 }

async function change(request: GatewayRequest, method: string, params: Record<string, unknown>): Promise<PluginChange> {
  const result = await request(method, params, SLOW)
  return { needsRestart: result?.restartRequired === true }
}

export async function loadPlugins(request: GatewayRequest): Promise<Plugins> {
  const { plugins } = await request('plugins.list', {})
  return {
    installed: plugins
      .filter((plugin: any) => plugin.installed)
      .map((plugin: any) => ({
        id: plugin.id,
        name: plugin.name,
        description: plugin.description ?? '',
        version: plugin.version,
        enabled: plugin.enabled,
        state: plugin.state,
        builtIn: plugin.origin === 'bundled',
        removable: plugin.removable === true,
        connectsChatApp: Boolean(plugin.channelIds?.length),
        // Other makers' entries can be pinned to an older version than the installed one.
        ...(plugin.removable && plugin.packageName?.startsWith('@openclaw/') && { updateFrom: plugin.catalogId }),
        error: plugin.error,
      })),
    official: plugins
      .filter((plugin: any) => !plugin.installed && plugin.origin === 'official' && plugin.install)
      .map(({ id, name, description }: any) => ({ id, name, description: description ?? '' })),
  }
}

const isOlder = (version: string, than: string) => version.localeCompare(than, 'en', { numeric: true }) < 0

/**
 * Ids of the plugins with a newer version. An update brings the version that belongs to
 * the running OpenClaw, so a release for a later OpenClaw does not count.
 */
export async function findPluginUpdates(request: GatewayRequest, installed: PluginRow[], gatewayVersion: string): Promise<string[]> {
  const checked = await Promise.all(
    installed.map(async ({ id, version, updateFrom }) => {
      if (!updateFrom || !version || !isOlder(version, gatewayVersion)) return []
      try {
        const { plugin } = await request('plugins.catalog.get', { id: updateFrom })
        const newest = plugin.catalog.latestVersion
        return newest && isOlder(version, newest) ? [id] : []
      } catch {
        return []
      }
    }),
  )
  return checked.flat()
}

export function setPluginEnabled(request: GatewayRequest, pluginId: string, enabled: boolean): Promise<PluginChange> {
  return change(request, 'plugins.setEnabled', { pluginId, enabled })
}

/** `source: 'official'` makes the Gateway refuse anything outside OpenClaw's own catalog. */
export function installOfficialPlugin(request: GatewayRequest, pluginId: string): Promise<PluginChange> {
  return change(request, 'plugins.install', { source: 'official', pluginId })
}

export function updatePlugin(request: GatewayRequest, pluginId: string): Promise<PluginChange> {
  return change(request, 'plugins.install', { source: 'official', pluginId, mode: 'update' })
}

/** Deletes its files and its settings, also those of a chat app it brings. */
export function removePlugin(request: GatewayRequest, pluginId: string): Promise<PluginChange> {
  return change(request, 'plugins.uninstall', { pluginId })
}
