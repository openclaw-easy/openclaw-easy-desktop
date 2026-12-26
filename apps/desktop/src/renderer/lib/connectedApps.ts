import { readToolLimit } from '../../shared/toolSettings'
import { patchGatewayConfig, type GatewayRequest } from '../stores/gatewayStore'

/** `id` is the app's name in the assistant's settings (`mcp.servers`). */
export interface App {
  id: string
  name: string
  url: string
}

/**
 * Services that run their own MCP server with sign-in in the browser and accept
 * new clients without a registration by us. Each id also needs an `apps.data_<id>` text.
 */
export const APPS: App[] = [
  { id: 'notion', name: 'Notion', url: 'https://mcp.notion.com/mcp' },
  { id: 'todoist', name: 'Todoist', url: 'https://ai.todoist.net/mcp' },
  { id: 'airtable', name: 'Airtable', url: 'https://mcp.airtable.com/mcp' },
  { id: 'atlassian', name: 'Jira & Confluence', url: 'https://mcp.atlassian.com/v1/mcp' },
  { id: 'linear', name: 'Linear', url: 'https://mcp.linear.app/mcp' },
  { id: 'monday', name: 'monday.com', url: 'https://mcp.monday.com/mcp' },
]

/** `off`: switched off in the settings outside this app. */
export type AppState = 'connected' | 'waiting' | 'signIn' | 'off'

export interface ConnectedApp {
  app: App
  state: AppState
}

export interface ConnectedApps {
  connected: ConnectedApp[]
  available: App[]
  /** Names of servers that were not set up on this page. */
  others: string[]
  /** The tool settings may keep the assistant from using apps. */
  limited: boolean
}

const STATES: Record<string, AppState> = {
  authorized: 'connected',
  'pending-authorization': 'waiting',
  'requires-authorization': 'signIn',
  unauthenticated: 'signIn',
}

/** Connecting to a service for the first time can take a while. */
const SLOW = { timeoutMs: 60_000 }

async function loadServers(request: GatewayRequest): Promise<{ config: any; servers: Record<string, any> }> {
  const { config } = await request('config.get', {})
  return { config, servers: config.mcp?.servers ?? {} }
}

async function loadStates(request: GatewayRequest): Promise<Record<string, AppState>> {
  const { servers } = await request('mcp.authStatus', {})
  return Object.fromEntries(servers.map((server: any) => [server.serverName, STATES[server.state]]))
}

export async function loadConnectedApps(request: GatewayRequest): Promise<ConnectedApps> {
  const [{ config, servers }, states] = await Promise.all([loadServers(request), loadStates(request)])
  const isOurs = (app: App) => servers[app.id]?.url === app.url
  return {
    connected: APPS.filter(isOurs).map((app) => ({ app, state: states[app.id] ?? 'off' })),
    available: APPS.filter((app) => !servers[app.id]),
    others: Object.keys(servers).filter((name) => !APPS.some((app) => app.id === name && isOurs(app))),
    limited: readToolLimit(config) !== null,
  }
}

/** Returns the page where the user signs in, or nothing when no sign-in is needed. */
export async function connectApp(request: GatewayRequest, app: App): Promise<string | undefined> {
  const { servers } = await loadServers(request)
  const current = servers[app.id]
  if (current && current.url !== app.url) throw new Error(`"${app.id}" is already set up with another address.`)
  if (!current) {
    const server = { url: app.url, transport: 'streamable-http', auth: 'oauth' }
    await patchGatewayConfig(() => ({ mcp: { servers: { [app.id]: server } } }), request)
    for (let tries = 0; tries < 10 && !(await loadStates(request))[app.id]; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  }
  const { status, authorizationUrl } = await request('mcp.authLogin', { serverName: app.id }, SLOW)
  if (status === 'authorized') return undefined
  if (URL.parse(authorizationUrl)?.protocol !== 'https:') throw new Error('The sign-in page is not secure.')
  return authorizationUrl
}

/**
 * Asks for a tool that does not exist: the Gateway connects to the app, lists
 * its tools and answers "not_found", so nothing runs. Any other answer means
 * that it could not connect.
 */
export async function testApp(request: GatewayRequest, app: App): Promise<void> {
  const { error } = await request('tools.invoke', { name: `${app.id}__openclaw-easy-connection-test` }, SLOW)
  if (error?.code !== 'not_found') throw new Error(error?.message)
}

export async function disconnectApp(request: GatewayRequest, { app, state }: ConnectedApp): Promise<void> {
  if (state !== 'off') await request('mcp.authLogout', { serverName: app.id })
  await patchGatewayConfig(() => ({ mcp: { servers: { [app.id]: null } } }), request)
}
