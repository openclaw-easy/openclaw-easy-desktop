import { useCallback, useEffect, useState } from 'react'
import { Accessibility, Camera, Mic, Monitor } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../ui/button'
import { Status } from '../../ui/notice'
import { Row, Rows, Section } from '../../ui/page'

const ICONS = { microphone: Mic, camera: Camera, screen: Monitor, accessibility: Accessibility }
type PermissionId = keyof typeof ICONS

const STATES = {
  granted: { tone: 'ok', label: 'tools.granted' },
  denied: { tone: 'warn', label: 'tools.denied' },
  restricted: { tone: 'warn', label: 'tools.restricted' },
  'not-determined': { tone: 'off', label: 'tools.notDetermined' },
} as const
type PermissionState = keyof typeof STATES

type Permissions = Partial<Record<PermissionId, PermissionState>>

const isWindows = () => window.electronAPI.getPlatform() === 'win32'

async function readPermissions(): Promise<Permissions> {
  if (!isWindows()) return ((await window.electronAPI.checkAllPermissions()) ?? {}) as Permissions
  // Windows has no such setting for the screen and for controlling other programs.
  const ask = async (name: string): Promise<PermissionState> => {
    const state = await navigator.permissions.query({ name: name as PermissionName }).then((result) => result.state, () => 'prompt')
    return state === 'prompt' ? 'not-determined' : (state as PermissionState)
  }
  const [microphone, camera] = await Promise.all([ask('microphone'), ask('camera')])
  return { microphone, camera }
}

/** What the operating system lets this app use. */
export function DevicePermissions() {
  const { t } = useTranslation()
  const [permissions, setPermissions] = useState<Permissions>({})
  const [busy, setBusy] = useState<PermissionId | null>(null)

  const load = useCallback(
    () => readPermissions().then(setPermissions, (error) => console.warn('[DevicePermissions] Could not read them:', error)),
    [],
  )

  // People change these in the system settings and then come back.
  useEffect(() => {
    void load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [load])

  const change = async (id: PermissionId, canAsk: boolean) => {
    setBusy(id)
    try {
      if (canAsk) await window.electronAPI.requestPermission(id as 'microphone' | 'camera')
      else await window.electronAPI.openPermissionSettings(id)
      await load()
    } finally {
      setBusy(null)
    }
  }

  const known = (Object.keys(ICONS) as PermissionId[]).filter((id) => permissions[id])
  if (known.length === 0) return null
  return (
    <Section title={t('tools.system')} text={t('tools.systemDesc')}>
      <Rows>
        {known.map((id) => {
          const state = permissions[id]!
          const canAsk = !isWindows() && state === 'not-determined' && (id === 'microphone' || id === 'camera')
          return (
            <Row
              key={id}
              icon={ICONS[id]}
              title={t(`tools.${id}`)}
              text={t(`tools.${id}Desc`)}
              actions={
                <>
                  <Status tone={STATES[state].tone}>{t(STATES[state].label)}</Status>
                  {state !== 'granted' && state !== 'restricted' && (
                    <Button size="sm" className="ml-3" busy={busy === id} onClick={() => change(id, canAsk)}>
                      {t(canAsk ? 'tools.requestAccess' : 'tools.openSettings')}
                    </Button>
                  )}
                </>
              }
            />
          )
        })}
      </Rows>
    </Section>
  )
}
