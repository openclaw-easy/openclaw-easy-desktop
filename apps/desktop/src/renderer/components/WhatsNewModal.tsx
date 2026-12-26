import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarClock, DatabaseBackup, KeyRound, Sparkles, type LucideIcon } from 'lucide-react'
import { Button } from './ui/button'
import { Dialog } from './ui/dialog'
import { useWhatsNewStore } from '../stores/whatsNewStore'
import { BrandLobster } from './ui/brand-lobster'

// Updated once per release: 2 to 4 changes that people can see or feel, told
// from their side of the screen.
const RELEASE_HIGHLIGHTS: Array<{ icon: LucideIcon; title: string; body: string }> = [
  {
    icon: Sparkles,
    title: 'A new look on every page',
    body: 'Pages are calmer and easier to read, and the menu has clearer names. In the chat, Enter now sends your message and Shift+Enter starts a new line.',
  },
  {
    icon: KeyRound,
    title: 'Use an AI account you already have',
    body: 'On the page “AI provider” you can sign in with ChatGPT and other services, without a key. “Save and test” shows at once whether your assistant can answer.',
  },
  {
    icon: CalendarClock,
    title: 'Automations that reach you',
    body: 'Let your assistant do things on a schedule, such as a morning summary, and get the result in the chat app you use.',
  },
  {
    icon: DatabaseBackup,
    title: 'Your data gets an upgrade',
    body: 'The first start saves a copy of your data and then upgrades it, which can take a few minutes. Version 2026.12.21 and older cannot read it afterwards.',
  },
]

/** Opens once after an update, and again from the version in the sidebar. */
export function WhatsNewModal() {
  const { t } = useTranslation()
  const { open, version, init, dismiss } = useWhatsNewStore()

  useEffect(() => {
    void init()
  }, [init])

  return (
    <Dialog
      open={open}
      onClose={dismiss}
      width="md"
      mark={<BrandLobster size={48} className="-mb-1 shrink-0" />}
      title={t('whatsNew.title')}
      text={t('whatsNew.version', { version })}
      actions={<Button variant="primary" onClick={dismiss}>{t('whatsNew.continue')}</Button>}
    >
      <ul lang="en" className="space-y-4">
        {RELEASE_HIGHLIGHTS.map(({ icon: Icon, title, body }) => (
          <li key={title} className="flex items-start gap-3.5">
            <Icon aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-sea" />
            <div className="min-w-0">
              <h3 className="font-sans text-base font-semibold tracking-normal">{title}</h3>
              <p className="mt-0.5 text-sm text-body">{body}</p>
            </div>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
