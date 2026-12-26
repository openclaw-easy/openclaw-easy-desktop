import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Clock, Globe, GraduationCap, MessageCircle, MessagesSquare, Play, RotateCw, ShieldCheck, Sparkles, type LucideIcon } from 'lucide-react'
import { hasChosenAI } from '../../../../shared/appConfig'
import { DEFAULT_GATEWAY_PORT } from '../../../../shared/constants'
import type { AppStatus } from '../../../hooks/useAppBridge'
import { cn } from '../../../lib/utils'
import { useChannelStatusStore } from '../../../stores/channelStatusStore'
import { BrandLobster } from '../../ui/brand-lobster'
import { Button } from '../../ui/button'
import { Bubble, Loading } from '../../ui/states'
import { Notice } from '../../ui/notice'
import { Card, Section } from '../../ui/page'
import { startupMessage } from '../startupMessage'

interface HomeSectionProps {
  status: AppStatus
  onStart: () => Promise<void>
  onStop: () => Promise<void>
  onOpen: (page: string) => void
  onOpenDashboard: () => Promise<void>
}

const EXPLORE: Array<{ page: string; icon: LucideIcon; title: string; text: string }> = [
  { page: 'setup', icon: MessagesSquare, title: 'nav.chatApps', text: 'home.chatAppsText' },
  { page: 'cron', icon: Clock, title: 'nav.automations', text: 'home.automationsText' },
  { page: 'skills', icon: GraduationCap, title: 'nav.skills', text: 'home.skillsText' },
  { page: 'aiconfig', icon: Sparkles, title: 'nav.aiProvider', text: 'home.aiText' },
  { page: 'tools', icon: ShieldCheck, title: 'nav.permissions', text: 'home.permissionsText' },
]

/** Whether an AI is chosen and a chat app connected; null until both are known. */
function useSetup() {
  const chatApps = useChannelStatusStore((state) => state.statuses)
  const [setup, setSetup] = useState<{ ai: boolean; chatApp: boolean } | null>(null)
  useEffect(() => {
    Promise.all([
      window.electronAPI.getConfig(),
      window.electronAPI.getOpenClawConfig(),
      window.electronAPI.getConnectedChannels(),
    ]).then(
      ([app, openclaw, connected]) => setSetup({ ai: hasChosenAI(app, openclaw?.config), chatApp: connected.length > 0 }),
      (error) => {
        console.warn('[Home] Could not tell what is missing:', error)
        setSetup({ ai: true, chatApp: true })
      },
    )
  }, [chatApps])
  return setup
}

export function HomeSection({ status, onStart, onStop, onOpen, onOpenDashboard }: HomeSectionProps) {
  const { t } = useTranslation()
  const setup = useSetup()
  const [stopping, setStopping] = useState(false)
  const [openingDashboard, setOpeningDashboard] = useState(false)
  const starting = status.status === 'starting'
  const running = status.isRunning
  const startup = startupMessage(status)

  const stop = async () => {
    setStopping(true)
    try {
      await onStop()
    } finally {
      setStopping(false)
    }
  }

  if (!setup) return <Loading className="h-full" />

  const steps = [
    { title: 'home.stepAi', done: setup.ai },
    { title: 'home.stepStart', done: running },
    { title: 'nextStep.chatApp.title', done: setup.chatApp },
  ]
  const current = steps.findIndex(({ done }) => !done)

  // Without an AI the button for the next step is another one, so the way out stands next to the failure.
  const retryInNotice = startup?.action === 'retry' && !setup.ai

  const startButton = (variant: 'primary' | 'secondary') => (
    <Button variant={variant} size="lg" icon={Play} busy={starting} disabled={stopping} onClick={onStart}>
      {t(starting ? 'common.launching' : startup?.action === 'retry' ? 'common.tryAgain' : 'home.start')}
    </Button>
  )
  const stopButton = (
    <Button variant="quiet" size="lg" busy={stopping} onClick={stop}>
      {t(stopping ? 'common.stopping' : starting ? 'common.cancel' : 'home.stop')}
    </Button>
  )

  const hero = !setup.ai && !starting
    ? {
        title: t('nextStep.ai.title'),
        text: t('nextStep.ai.text'),
        actions: (
          <>
            <Button variant="primary" size="lg" icon={Sparkles} onClick={() => onOpen('aiconfig')}>{t('nextStep.ai.button')}</Button>
            {running ? stopButton : !retryInNotice && startButton('secondary')}
          </>
        ),
      }
    : running
      ? {
          title: t('home.onTitle'),
          text: t('home.onText'),
          actions: (
            <>
              <Button variant="primary" size="lg" icon={MessageCircle} onClick={() => onOpen('chat')}>{t('home.openChat')}</Button>
              {stopButton}
            </>
          ),
        }
      : {
          title: t(starting ? 'home.startingTitle' : 'home.offTitle'),
          text: t(starting ? 'home.startingText' : 'home.offText'),
          actions: <>{startButton('primary')}{starting && stopButton}</>,
        }

  return (
    <div className="flex h-full flex-col">
      <div className="window-drag h-10 shrink-0" />
      <div className="gutter min-h-0 flex-1 overflow-y-auto px-8 pb-10">
        <div className="mx-auto max-w-page space-y-8">
          <div className="flex items-start gap-7 pt-2">
            <BrandLobster size={132} className="shrink-0" />
            <Bubble className="flex-1 p-6">
              <h1 className="text-2xl">{hero.title}</h1>
              <p className="mt-1.5 max-w-[60ch] text-body">
                {starting && startup?.tone === 'progress' ? t(startup.key) : hero.text}
              </p>
              {!starting && startup?.tone === 'progress' && <Notice tone="info" busy className="mt-4">{t(startup.key)}</Notice>}
              {startup?.tone === 'error' && (
                <Notice
                  tone={running ? 'warn' : 'bad'}
                  inline
                  className="mt-4"
                  actions={
                    startup.action === 'doctor' ? (
                      <Button size="sm" onClick={() => onOpen('doctor')}>{t('startup.openDoctor')}</Button>
                    ) : (
                      retryInNotice && <Button size="sm" icon={RotateCw} onClick={onStart}>{t('common.tryAgain')}</Button>
                    )
                  }
                >
                  {t(startup.key)}
                </Notice>
              )}
              <div className="mt-5 flex flex-wrap gap-2.5">{hero.actions}</div>
            </Bubble>
          </div>

          {(!setup.ai || !setup.chatApp) && (
            <Section title={t('home.stepsTitle')}>
              <Card className="p-0">
                <ol className="grid grid-cols-3 divide-x">
                  {steps.map(({ title, done }, index) => (
                    <Step key={title} number={index + 1} title={t(title)} done={done} current={index === current} />
                  ))}
                </ol>
                {/* The bubble above has the buttons for the first two steps. */}
                {current === 2 && (
                  <div className="flex items-center justify-between gap-6 border-t px-5 py-4">
                    <p className="text-sm">{t('nextStep.chatApp.text')}</p>
                    <Button onClick={() => onOpen('setup')}>{t('nextStep.chatApp.button')}</Button>
                  </div>
                )}
              </Card>
            </Section>
          )}

          <Section title={t('home.exploreTitle')}>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
              {EXPLORE.map(({ page, icon, title, text }) => (
                <ExploreCard key={page} icon={icon} title={t(title)} text={t(text)} onClick={() => onOpen(page)} />
              ))}
              <ExploreCard
                icon={Globe}
                title={t('home.dashboard')}
                text={t(running ? 'home.dashboardText' : 'common.startAssistantFirst')}
                disabled={!running || openingDashboard}
                onClick={async () => {
                  setOpeningDashboard(true)
                  await onOpenDashboard()
                  setOpeningDashboard(false)
                }}
              />
            </div>
          </Section>

          <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-soft">
            {running && <span>{t('home.port', { port: status.port || DEFAULT_GATEWAY_PORT })}</span>}
            {running && typeof status.pid === 'number' && <span>{t('home.process', { pid: status.pid })}</span>}
            {running && status.gatewayMode === 'external' && <span>{t('home.external')}</span>}
          </div>
        </div>
      </div>
    </div>
  )
}

function Step({ number, title, done, current }: { number: number; title: string; done: boolean; current: boolean }) {
  const { t } = useTranslation()
  return (
    <li aria-current={current ? 'step' : undefined} className="flex items-center gap-3 px-5 py-4">
      <span
        className={cn(
          'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-sm font-semibold',
          done ? 'border-transparent bg-ok-tint text-ok' : current ? 'border-sea bg-sea text-card' : 'border-edge text-soft',
        )}
      >
        {done ? <Check aria-hidden strokeWidth={3} className="h-4 w-4" /> : number}
      </span>
      <span className="min-w-0">
        <span className={cn('block text-sm leading-tight', current ? 'font-semibold text-ink' : 'text-soft')}>{title}</span>
        {done && <span className="text-xs font-semibold text-ok">{t('home.stepDone')}</span>}
        {current && <span className="text-xs font-semibold text-sea">{t('home.stepNow')}</span>}
      </span>
    </li>
  )
}

function ExploreCard({ icon: Icon, title, text, disabled, onClick }: {
  icon: LucideIcon
  title: string
  text: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex items-start gap-3 rounded-card border bg-card p-4 text-left transition-colors enabled:hover:border-edge disabled:cursor-not-allowed disabled:opacity-60"
    >
      <Icon aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-sea" />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-ink">{title}</span>
        <span className="mt-0.5 block text-sm text-soft">{text}</span>
      </span>
    </button>
  )
}
