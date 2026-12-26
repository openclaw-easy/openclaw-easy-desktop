import type { ComponentType } from 'react'
import {
  Activity,
  Bot,
  Brain,
  Clock,
  FolderOpen,
  Globe,
  GraduationCap,
  HardDrive,
  Home,
  MessageCircle,
  MessagesSquare,
  Plug,
  Plus,
  Puzzle,
  Settings,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  UserCheck,
} from 'lucide-react'

export interface NavItem {
  /** Also the page the entry opens. */
  id: string
  /** Text key, or the name itself for the chat apps. */
  label: string
  icon: ComponentType<{ className?: string }>
  /** What people may type in the search to find the page. */
  keywords?: string
}

export interface NavGroup {
  id: 'main' | 'chatApps' | 'assistant' | 'more'
  label?: string
  /** Pages that few people need, closed until someone opens them. */
  folded?: boolean
  items: NavItem[]
}

export const navGroups: NavGroup[] = [
  {
    id: 'main',
    items: [
      { id: 'home', label: 'nav.home', icon: Home, keywords: 'start dashboard status' },
      { id: 'chat', label: 'nav.chat', icon: MessageCircle, keywords: 'talk message ask' },
      { id: 'sessions', label: 'nav.sessions', icon: MessagesSquare, keywords: 'history sessions chats' },
      { id: 'cron', label: 'nav.automations', icon: Clock, keywords: 'schedule task cron reminder' },
    ],
  },
  {
    id: 'chatApps',
    label: 'nav.chatApps',
    items: [
      { id: 'setup', label: 'nav.manageChannel', icon: Plus, keywords: 'channel connect telegram whatsapp wechat discord slack feishu line' },
      { id: 'access', label: 'nav.access', icon: UserCheck, keywords: 'access control security allowlist pairing dm group' },
    ],
  },
  {
    id: 'assistant',
    label: 'nav.assistant',
    items: [
      { id: 'aiconfig', label: 'nav.aiProvider', icon: Sparkles, keywords: 'model openai anthropic byok claude key voice' },
      { id: 'skills', label: 'nav.skills', icon: GraduationCap, keywords: 'learn abilities' },
      { id: 'memory', label: 'nav.memory', icon: Brain, keywords: 'remember notes forget knowledge' },
      { id: 'apps', label: 'nav.apps', icon: Plug, keywords: 'mcp connect integrations notion todoist jira linear airtable monday' },
      { id: 'browser', label: 'nav.browser', icon: Globe, keywords: 'web automation chrome sign in' },
      { id: 'tools', label: 'nav.permissions', icon: ShieldCheck, keywords: 'security tools allow commands microphone camera' },
    ],
  },
  {
    id: 'more',
    label: 'nav.more',
    folded: true,
    items: [
      { id: 'agents', label: 'nav.agents', icon: Bot, keywords: 'persona system prompt routing' },
      { id: 'workspace', label: 'nav.workspace', icon: FolderOpen, keywords: 'workspace soul personality folder' },
      { id: 'models', label: 'nav.localModels', icon: HardDrive, keywords: 'ollama local offline' },
      { id: 'plugins', label: 'nav.plugins', icon: Puzzle, keywords: 'extensions install' },
      { id: 'activity', label: 'nav.activityLog', icon: Activity, keywords: 'log events history' },
      { id: 'doctor', label: 'nav.doctor', icon: Stethoscope, keywords: 'health diagnose fix repair support' },
    ],
  },
]

export const settingsItem: NavItem = {
  id: 'settings',
  label: 'nav.appSettings',
  icon: Settings,
  keywords: 'preferences language theme update backup',
}

/** The connected chat apps stand above the other entries of their group. */
export function navItems(group: NavGroup, chatApps: NavItem[]): NavItem[] {
  return group.id === 'chatApps' ? [...chatApps, ...group.items] : group.items
}
