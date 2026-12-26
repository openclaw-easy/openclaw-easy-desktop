import React, { useCallback, useRef, useState, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  ActivitySection,
  AddNewChannelSection,
  AgentsSection,
  AIProviderSection,
  ChatSection,
  DoctorSection,
  ModelsSection,
  SkillsSection,
  PluginsSection,
  AutomationsSection,
  ToolsSection,
  AccessControlSection,
  BrowserSection,
  ConnectedAppsSection,
  MemorySection,
  ChannelSection,
  HomeSection,
  SessionsSection,
  WorkspaceSection,
} from "./sections";
import { ExternalLink, Globe, MessageCircle, Play, Power, RefreshCw } from "lucide-react";
import { CommandPalette, type PaletteAction } from "../CommandPalette";
import { useAppBridge } from "../../hooks/useAppBridge";
import { ChannelSetupDialog } from "./ChannelSetupDialog";
import { SettingsContent } from "./SettingsContent";
import { ApprovalDialog } from "./ApprovalDialog";
import { UnsavedQuestion } from "./UnsavedQuestion";
import { startupMessage } from "./startupMessage";
import { UpdateBanner } from "./UpdateBanner";
import { ConfigNotices } from "./ConfigNotices";
import { OpenBotNotice } from './OpenBotNotice';
import { useAppUpdater } from "../../hooks/useAppUpdater";
import { AssistantContext } from "../../contexts/AssistantContext";
import { Toasts, useToast } from "../../contexts/ToastContext";
import { Sidebar, type AssistantState } from "./Sidebar";
import { navGroups, navItems, settingsItem } from "./sidebarNav";
import { newlyFailed } from "../../lib/automations";
import { useDmAccessStore } from "../../stores/dmAccessStore";
import { chat, gateway, startGateway, startConversation } from "../../gateway/app-gateway";
import type { ChatOffer } from "../../gateway/chat-rows";
import { askBeforeLosing } from "../../stores/unsavedStore";
import { useChannelStatusStore, watchChannelStatus } from "../../stores/channelStatusStore";
import { chatAppName } from "../../lib/chatAppName";
import { CHAT_APPS, findChatApp } from "../../../shared/chatApps";
import { MAIN_SESSION } from "../../../shared/constants";
import { getChannelIcon } from "../ui/channel-icons";

export function OpenclawEasyDashboard() {
  const { t } = useTranslation();
  // Custom hooks
  const { status, logs, startOpenClaw, stopOpenClaw } = useAppBridge();
  const isAutoRestarting = status.status === 'starting' && status.stage === 'restarting';
  const channelStatuses = useChannelStatusStore((state) => state.statuses);
  useEffect(() => watchChannelStatus(), []);
  // Chat app whose setup dialog is open
  const [setupChannel, setSetupChannel] = useState<string | null>(null);
  const { addToast } = useToast();
  // Local component state (only orchestration state)
  const [activeChannel, showPage] = useState<string>("home");
  const shownPage = useRef(activeChannel);
  shownPage.current = activeChannel;
  const setActiveChannel = useCallback((page: string) => {
    if (page !== shownPage.current) askBeforeLosing(() => showPage(page));
  }, []);

  // The assistant restarts in the background after some changes, such as another AI.
  const [restartStatus, setRestartStatus] = useState<{ status: 'queued' | 'restarting' | 'ready' | 'failed'; reason: string } | null>(null);
  useEffect(() => {
    if (!window.electronAPI?.onGatewayRestartStatus) return;
    const cleanup = window.electronAPI.onGatewayRestartStatus((event) => {
      setRestartStatus(event);
      if (event.status === 'ready' || event.status === 'failed') {
        setTimeout(() => setRestartStatus(null), 2500);
      }
    });
    return cleanup;
  }, []);

  const dmRequests = useDmAccessStore((state) => state.requests);
  const announcedDmRequests = useRef(new Set<string>());
  useEffect(() => {
    for (const request of dmRequests) {
      if (announcedDmRequests.current.has(request.requestId)) continue;
      announcedDmRequests.current.add(request.requestId);
      if (activeChannel === 'access') continue;
      addToast(
        t('access.newRequest', { sender: request.senderName ?? request.senderId, channel: request.channelLabel }),
        'info',
        20000,
        {
          label: t('access.review'),
          onClick: () => {
            setActiveChannel('access');
          },
        }
      );
    }
  }, [dmRequests, activeChannel, addToast, t]);

  const failingAutomations = useRef(new Set<string>());
  useEffect(() => gateway.on('cron', (event) => {
    const failure = newlyFailed(event, failingAutomations.current);
    if (!failure) return;
    const text = t(failure.kind === 'failed' ? 'automations.notifyFailed' : 'automations.notifyUndelivered', {
      name: failure.name || t('automations.unnamed'),
    });
    addToast(text, 'error', 20000, { label: t('automations.open'), onClick: () => setActiveChannel('cron') });
    void window.electronAPI.notifyIfAway(t('nav.automations'), text);
  }), [addToast, t]);

  const [suggested, setSuggested] = useState<string | null>(null);
  const clearSuggested = useCallback(() => setSuggested(null), []);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const updater = useAppUpdater();

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const isPaletteKey = (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k';
      if (isPaletteKey) {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const openConversation = useCallback((key: string) => {
    chat.open(key);
    setActiveChannel('chat');
  }, []);
  const startNewChat = useCallback(() => {
    startConversation().then(openConversation, () => addToast(t('sessions.createFailed'), 'error'));
  }, [openConversation, addToast, t]);
  const [offer, setOffer] = useState<(ChatOffer & { agentId: string }) | null>(null);
  const clearOffer = useCallback(() => setOffer(null), []);
  const openOffer = useCallback((offer: ChatOffer) => {
    const agentId = /^agent:([^:]+):/.exec(chat.state.getState().sessionKey)?.[1] ?? 'main';
    setOffer({ ...offer, agentId });
    setActiveChannel(offer.kind === 'skill' ? 'skills' : 'plugins');
  }, []);
  const goToConversations = useCallback(() => setActiveChannel('sessions'), []);
  const openAdvancedDashboard = useCallback(async () => {
    const opened = await window.electronAPI.openDashboard().catch(() => false);
    if (!opened) addToast(t('home.dashboardFailed'), 'error');
  }, [addToast, t]);
  const goToProvider = useCallback(() => setActiveChannel('aiconfig'), []);
  const goToDoctor = useCallback(() => setActiveChannel('doctor'), []);
  const startup = useMemo(() => startupMessage(status), [status]);
  const assistantForPages = useMemo(() => ({ status, start: startOpenClaw, openDoctor: goToDoctor }), [status, startOpenClaw, goToDoctor]);

  useEffect(startGateway, []);
  useEffect(() => {
    if (status.isRunning && gateway.state.getState().status === 'offline') gateway.reconnect();
  }, [status.isRunning]);

  const isChatAppPage = findChatApp(activeChannel) !== undefined;
  const chatApps = CHAT_APPS.filter(({ id }) => channelStatuses[id]).map(({ id }) => ({
    id,
    label: chatAppName(t, id),
    icon: getChannelIcon(id) ?? MessageCircle,
  }));

  const assistant: AssistantState =
    isAutoRestarting ? { tone: 'warn', text: t('restart.restarting'), busy: true }
    : restartStatus?.status === 'queued' ? { tone: 'warn', text: t('restart.applying'), busy: true }
    : restartStatus?.status === 'restarting' ? { tone: 'warn', text: t('restart.restarting'), busy: true }
    : restartStatus?.status === 'ready' ? { tone: 'ok', text: t('restart.applied') }
    : restartStatus?.status === 'failed' ? { tone: 'bad', text: t('restart.failed') }
    : status.isRunning ? { tone: 'ok', text: t('sidebar.on') }
    : status.status === 'starting' ? { tone: 'warn', text: t('sidebar.starting'), busy: true }
    : { tone: 'off', text: t('sidebar.off') };

  const restartAssistant = async () => {
    await stopOpenClaw();
    await new Promise((resolve) => setTimeout(resolve, 600));
    await startOpenClaw();
  };
  const pages = [...navGroups.flatMap((group) => navItems(group, chatApps)), settingsItem];
  const paletteActions: PaletteAction[] = [
    ...pages.map(({ id, label, icon, keywords }) => ({
      id, icon, keywords, group: t('commandPalette.pages'), title: t(label), perform: () => setActiveChannel(id),
    })),
    ...(status.isRunning
      ? [
          { id: 'stop', icon: Power, title: t('home.stop'), keywords: 'shutdown gateway quit', perform: stopOpenClaw },
          { id: 'restart', icon: RefreshCw, title: t('commandPalette.restart'), keywords: 'reload reboot gateway', perform: restartAssistant },
        ]
      : [{ id: 'start', icon: Play, title: t('home.start'), keywords: 'launch run gateway online', perform: startOpenClaw }]
    ).map((action) => ({ ...action, group: t('nav.assistant') })),
    { id: 'dashboard', icon: Globe, group: t('nav.assistant'), title: t('home.dashboard'), keywords: 'browser localhost web ui', perform: openAdvancedDashboard },
    { id: 'docs', icon: ExternalLink, group: t('commandPalette.helpGroup'), title: t('commandPalette.docs'), keywords: 'help manual documentation', perform: () => window.electronAPI.openExternal('https://openclaw-easy.com') },
  ];

  return (
    <div className="flex h-screen">
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} actions={paletteActions} />
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggleCollapsed={() => setSidebarCollapsed((collapsed) => !collapsed)}
        page={activeChannel}
        onSelect={setActiveChannel}
        onSearch={() => setPaletteOpen(true)}
        chatApps={chatApps}
        assistant={assistant}
      />

      {/* Windows shows its window buttons in the free area at the top; elsewhere it is 0. */}
      <main className="flex min-w-0 flex-1 flex-col bg-page">
        <div className="window-drag h-[env(titlebar-area-height,0px)] shrink-0" />
        <div className="window-drag gutter max-h-[40vh] shrink-0 overflow-y-auto px-8 empty:hidden [&>*]:mx-auto [&>*]:mt-4 [&>*]:max-w-page">
          <ConfigNotices />
          {updater.hasUpdate && updater.updateInfo && (
            <UpdateBanner
              latestVersion={updater.updateInfo.latestVersion}
              releaseDate={updater.updateInfo.releaseDate}
              onDownload={updater.downloadUpdate}
              onDismiss={updater.dismissUpdate}
              phase={updater.phase}
              percent={updater.percent}
              error={updater.error}
              onInstall={() => askBeforeLosing(updater.installUpdate)}
            />
          )}
          {activeChannel !== 'access' && <OpenBotNotice page={activeChannel} />}
        </div>

        {/* Chat stays mounted so a half-written message survives a look at another page. */}
        <div className={activeChannel === "chat" ? "min-h-0 flex-1" : "hidden"}>
          <ChatSection
            assistant={status.isRunning ? 'on' : status.status === 'starting' ? 'starting' : 'off'}
            startup={startup}
            onStart={startOpenClaw}
            onOpenDoctor={goToDoctor}
            isActive={activeChannel === "chat"}
            suggested={suggested}
            onSuggested={clearSuggested}
            onNewChat={startNewChat}
            onShowConversations={goToConversations}
            onGoToVoiceSettings={goToProvider}
            onChooseAI={goToProvider}
            onOpenOffer={openOffer}
          />
        </div>

        <AssistantContext.Provider value={assistantForPages}>
          <div key={activeChannel} className={activeChannel === "chat" ? "hidden" : "min-h-0 flex-1 animate-fade"}>
            {activeChannel === "home" && (
              <HomeSection
                status={status}
                onStart={startOpenClaw}
                onStop={stopOpenClaw}
                onOpen={setActiveChannel}
                onOpenDashboard={openAdvancedDashboard}
              />
            )}
            {activeChannel === "sessions" && (
              <SessionsSection onOpen={openConversation} onNewChat={startNewChat} onRemoved={(key) => chat.forget(key)} />
            )}
            {activeChannel === "cron" && (
              <AutomationsSection
                onAskInChat={(text) => {
                  if (chat.state.getState().conversation?.readOnly) chat.open(MAIN_SESSION);
                  setSuggested(text);
                  setActiveChannel("chat");
                }}
              />
            )}
            {isChatAppPage && (
              <ChannelSection
                channelId={activeChannel}
                onNavigate={setActiveChannel}
                onSetUpAgain={() => setSetupChannel(activeChannel)}
              />
            )}
            {activeChannel === "setup" && <AddNewChannelSection onSetUp={setSetupChannel} onOpen={setActiveChannel} />}
            {activeChannel === "access" && <AccessControlSection onAddChatApp={() => setActiveChannel('setup')} />}
            {activeChannel === "aiconfig" && (
              <AIProviderSection
                assistantRunning={status.isRunning}
                onStartAssistant={startOpenClaw}
                onGoToAgents={() => setActiveChannel('agents')}
                onGoToLocalModels={() => setActiveChannel('models')}
                onConnectChatApp={() => setActiveChannel('setup')}
              />
            )}
            {activeChannel === "skills" && (
              <SkillsSection
                wanted={offer?.kind === 'skill' && offer.id ? { ref: offer.id, agentId: offer.agentId } : null}
                onWantedSeen={clearOffer}
              />
            )}
            {activeChannel === "memory" && <MemorySection />}
            {activeChannel === "apps" && <ConnectedAppsSection />}
            {activeChannel === "browser" && <BrowserSection />}
            {activeChannel === "tools" && <ToolsSection />}
            {activeChannel === "agents" && <AgentsSection onChooseAI={goToProvider} />}
            {activeChannel === "workspace" && <WorkspaceSection />}
            {activeChannel === "models" && (
              <ModelsSection onGoToAgents={() => setActiveChannel('agents')} onConnectChatApp={() => setActiveChannel('setup')} />
            )}
            {activeChannel === "plugins" && (
              <PluginsSection
                wanted={offer?.kind === 'plugin' ? offer : null}
                onWantedSeen={clearOffer}
                onOpenDashboard={openAdvancedDashboard}
              />
            )}
            {activeChannel === "activity" && <ActivitySection logs={logs} onJump={setActiveChannel} />}
            {activeChannel === "doctor" && <DoctorSection />}
            {activeChannel === "settings" && <SettingsContent />}
          </div>
        </AssistantContext.Provider>
        <Toasts />
      </main>

      {setupChannel && (
        <ChannelSetupDialog
          channelId={setupChannel}
          assistantRunning={status.isRunning}
          onStartAssistant={startOpenClaw}
          onClose={() => setSetupChannel(null)}
          onConnected={() => {
            setSetupChannel(null);
            setActiveChannel(setupChannel);
          }}
        />
      )}

      <UnsavedQuestion />
      <ApprovalDialog />
    </div>
  );
}
