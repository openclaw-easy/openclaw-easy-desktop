import { useCallback, useEffect, useState } from 'react'
import { Download, ExternalLink, FolderOpen, GraduationCap, Loader2, RefreshCw, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useToast } from '../../../contexts/ToastContext'
import {
  installRequirement,
  loadSkills,
  saveSkillKey,
  setSkillEnabled,
  updateSkills,
  type InstalledSkill,
} from '../../../lib/skills'
import { sentences } from '../../../lib/sentences'
import type { GatewayRequest } from '../../../stores/gatewayStore'
import { errorMessage } from '../../../gateway/gateway-client'
import { Button, IconButton } from '../../ui/button'
import { Switch } from '../../ui/choice'
import { ConfirmDialog } from '../../ui/dialog'
import { Field, SearchInput, SecretInput } from '../../ui/field'
import { Notice, Status } from '../../ui/notice'
import { Row, Rows, Section } from '../../ui/page'
import { Loading } from '../../ui/states'

interface InstalledSkillsProps {
  request: GatewayRequest
  agentId: string
}

export function InstalledSkills({ request, agentId }: InstalledSkillsProps) {
  const { t } = useTranslation()
  const { addToast } = useToast()
  const [skills, setSkills] = useState<InstalledSkill[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** The key of the skill that is being changed, or `all` for the updates. */
  const [busy, setBusy] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [removing, setRemoving] = useState<InstalledSkill | null>(null)

  const load = useCallback(async () => {
    try {
      const found = await loadSkills(request, agentId)
      setSkills(found.sort((a, b) => Number(a.state === 'unavailable') - Number(b.state === 'unavailable') || a.name.localeCompare(b.name)))
      setError(null)
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [request, agentId])

  useEffect(() => void load(), [load])

  const run = async (what: string, action: () => Promise<unknown>) => {
    setBusy(what)
    try {
      await action()
    } catch (err) {
      addToast(t('common.failed', { message: errorMessage(err) }), 'error')
    } finally {
      await load()
      setBusy(null)
    }
  }

  const update = () =>
    run('all', async () => {
      const count = await updateSkills(request, agentId)
      addToast(t(count > 0 ? 'skills.updated' : 'skills.upToDate', { count }), 'success', 4000)
    })

  const remove = (skill: InstalledSkill) =>
    run(skill.key, async () => {
      const result = await window.electronAPI.removeSkill(skill.folder!.name, skill.folder!.shared ? null : agentId)
      if (!result.success) throw new Error(result.error)
      setRemoving(null)
    })

  const openFolder = async (skill: InstalledSkill) => {
    const result = await window.electronAPI.openSkillFolder(skill.folder!.name, skill.folder!.shared ? null : agentId)
    if (!result.success) addToast(t('common.failed', { message: result.error ?? '' }), 'error')
  }

  if (error !== null) {
    return <Notice tone="bad" title={t('skills.errorLoad')} actions={<Button size="sm" onClick={load}>{t('common.tryAgain')}</Button>}>{error}</Notice>
  }
  if (!skills) return <Loading />

  const words = filter.trim().toLowerCase()
  const shown = skills.filter((skill) => `${skill.name} ${skill.description}`.toLowerCase().includes(words))

  const row = (skill: InstalledSkill) => (
    <Row
      key={skill.key}
      mark={
        skill.emoji
          ? <span aria-hidden className="w-5 shrink-0 self-start text-center text-lg leading-6">{skill.emoji}</span>
          : <GraduationCap aria-hidden className="h-5 w-5 shrink-0 self-start text-soft" />
      }
      title={skill.name}
      badge={
        skill.state === 'needs-setup' ? <Status tone="warn">{t('skills.state_needs-setup')}</Status>
        : skill.state === 'unavailable' && <Status tone="off">{t('skills.state_unavailable')}</Status>
      }
      text={
        <>
          <p>{skill.description}</p>
          {skill.folder?.shared && <p className="mt-0.5">{t('skills.sharedHint')}</p>}
        </>
      }
      actions={
        <>
          {busy === skill.key && <Loader2 aria-hidden className="h-4 w-4 animate-spin text-soft" />}
          {skill.state === 'needs-setup' && (
            <Button size="sm" aria-expanded={open === skill.key} aria-label={`${t('skills.setUp')}: ${skill.name}`} onClick={() => setOpen(open === skill.key ? null : skill.key)}>
              {t('skills.setUp')}
            </Button>
          )}
          {skill.homepage && (
            <IconButton icon={ExternalLink} label={`${t('skills.homepage')}: ${skill.name}`} tooltip={t('skills.homepage')} onClick={() => window.electronAPI.openExternal(skill.homepage!)} />
          )}
          {skill.folder && (
            <>
              <IconButton icon={FolderOpen} label={`${t('skills.openSkillFolder')}: ${skill.name}`} tooltip={t('skills.openSkillFolder')} onClick={() => openFolder(skill)} />
              <IconButton danger icon={Trash2} label={`${t('skills.removeSkill')}: ${skill.name}`} tooltip={t('skills.removeSkill')} onClick={() => setRemoving(skill)} />
            </>
          )}
          {skill.state !== 'unavailable' && (
            <Switch
              checked={skill.state !== 'off'}
              label={skill.name}
              disabled={busy !== null}
              onChange={(enabled) => void run(skill.key, () => setSkillEnabled(request, skill, enabled))}
            />
          )}
        </>
      }
    >
      {skill.state === 'needs-setup' && open === skill.key && (
        <SetUp
          skill={skill}
          busy={busy !== null}
          onInstall={(id) => run(skill.key, () => installRequirement(request, agentId, skill, id))}
          onSaveKey={(key) => run(skill.key, () => saveSkillKey(request, skill, key))}
        />
      )}
    </Row>
  )

  const added = shown.filter((skill) => !skill.builtIn)
  const builtIn = shown.filter((skill) => skill.builtIn)

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
        <SearchInput className="min-w-[220px] flex-1" value={filter} placeholder={t('skills.searchPlaceholder')} onChange={(event) => setFilter(event.target.value)} />
        <span className="text-sm text-soft">
          {t('skills.summary', { ready: skills.filter((skill) => skill.state === 'ready').length, total: skills.length })}
        </span>
        <Button icon={RefreshCw} busy={busy === 'all'} disabled={busy !== null} onClick={update}>{t('skills.update')}</Button>
      </div>

      {shown.length === 0 && <p className="text-sm">{t('skills.noSkillsMatch', { search: filter })}</p>}
      {added.length > 0 && <Section title={t('skills.addedByYou')}><Rows>{added.map(row)}</Rows></Section>}
      {builtIn.length > 0 && <Section title={t('skills.builtIn')}><Rows>{builtIn.map(row)}</Rows></Section>}

      {removing && (
        <ConfirmDialog
          open
          title={t('skills.removeTitle', { name: removing.name })}
          text={t(removing.folder?.shared ? 'skills.removeBodyShared' : 'skills.removeBody')}
          confirm={t('skills.removeSkill')}
          busy={busy !== null}
          onConfirm={() => void remove(removing)}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  )
}

interface SetUpProps {
  skill: InstalledSkill
  busy: boolean
  onInstall: (installId: string) => void
  onSaveKey: (key: string) => void
}

function SetUp({ skill, busy, onInstall, onSaveKey }: SetUpProps) {
  const { t, i18n } = useTranslation()
  const [key, setKey] = useState('')
  return (
    <div className="ml-[34px] mt-3.5 space-y-4 border-t pt-4 text-sm">
      {skill.installs.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {skill.installs.map((option) => (
            <Button key={option.id} size="sm" icon={Download} disabled={busy} onClick={() => onInstall(option.id)}>{option.label}</Button>
          ))}
        </div>
      )}
      {skill.keyName && (
        <form
          className="flex max-w-lg items-end gap-2.5"
          onSubmit={(event) => {
            event.preventDefault()
            onSaveKey(key.trim())
          }}
        >
          <Field label={t('skills.keyLabel', { name: skill.keyName })} className="flex-1">
            <SecretInput value={key} onChange={(event) => setKey(event.target.value)} />
          </Field>
          <Button type="submit" disabled={busy || !key.trim()}>{t('common.save')}</Button>
        </form>
      )}
      {skill.manual.length > 0 && <p className="text-soft">{sentences(i18n.language, t('skills.manual', { list: skill.manual.join(', ') }), skill.homepage && t('skills.manualPage'))}</p>}
    </div>
  )
}
