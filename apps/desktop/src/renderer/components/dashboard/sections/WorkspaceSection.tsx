import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { FileText, FolderOpen, Plus, RefreshCw, RotateCcw, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useToast } from '../../../contexts/ToastContext'
import { useAgentChoice } from '../../../hooks/useAgentChoice'
import { useWorkspaceFile } from '../../../hooks/useWorkspaceFile'
import { cn } from '../../../lib/utils'
import { askBeforeLosing, useUnsavedStore } from '../../../stores/unsavedStore'
import { RESETTABLE_FILES } from '../../../../shared/workspaceFiles'
import { Button, IconButton } from '../../ui/button'
import { ConfirmDialog, Dialog } from '../../ui/dialog'
import { Field, Input } from '../../ui/field'
import { Badge, Notice } from '../../ui/notice'
import { Page } from '../../ui/page'
import { Empty, Loading } from '../../ui/states'
import { AgentSelect } from '../AgentSelect'
import { FileConflictNotice } from '../FileConflictNotice'

interface WorkspaceFile {
  name: string
  size: number
  modified: number
}

// Files OpenClaw gives a meaning, in the order they matter to people.
const KNOWN_FILES: Record<string, string> = {
  'SOUL.md': 'personality',
  'USER.md': 'aboutYou',
  'AGENTS.md': 'instructions',
  'IDENTITY.md': 'identity',
  'MEMORY.md': 'longTermMemory',
  'TOOLS.md': 'unused',
  'HEARTBEAT.md': 'unused',
}
const ORDER = Object.keys(KNOWN_FILES)
const rank = (name: string) => (ORDER.includes(name) ? ORDER.indexOf(name) : ORDER.length)

/** OpenClaw's own files are in capitals, and so are these. */
const fileName = (typed: string) => `${typed.trim().toUpperCase().replace(/\.md$/i, '')}.md`

export function WorkspaceSection() {
  const { t, i18n } = useTranslation()
  const { addToast } = useToast()
  const { agents, agentId, setAgentId } = useAgentChoice()
  const file = useWorkspaceFile(agentId)
  const { open: openFile, close: closeFile } = file
  const selected = file.name
  const [files, setFiles] = useState<WorkspaceFile[] | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [asking, setAsking] = useState<{ what: 'delete' | 'reset'; name: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const isUnused = (name: string) => KNOWN_FILES[name] === 'unused'
  const label = (name: string) => (KNOWN_FILES[name] && !isUnused(name) ? t(`workspace.${KNOWN_FILES[name]}`) : name)
  const hint = (name: string) => t(`workspace.${KNOWN_FILES[name] ?? 'otherFile'}Hint`)

  const refresh = useCallback(async (): Promise<WorkspaceFile[]> => {
    const result = await window.electronAPI.listWorkspaceFiles(agentId)
    const found = [...(result.files ?? [])].sort((a, b) => rank(a.name) - rank(b.name))
    setFiles(found)
    setListError(result.success ? null : result.error || t('workspace.loadFailed'))
    return found
  }, [agentId, t])

  // Show the first file when the page opens and when the assistant changes.
  useEffect(() => {
    let cancelled = false
    setFiles(null)
    closeFile()
    void refresh().then((found) => {
      if (!cancelled && found.length > 0) void openFile(found[0].name)
    })
    return () => { cancelled = true }
  }, [refresh, openFile, closeFile])

  const save = async (overwrite = false) => {
    if (!file.dirty || file.busy) return
    if (await file.save(overwrite)) await refresh()
  }

  // Keyboard shortcut: Cmd/Ctrl+S to save
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 's') {
        event.preventDefault()
        if (!asking && !creating && !useUnsavedStore.getState().leave) void save()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const openFolder = async () => {
    const result = await window.electronAPI.openWorkspaceDir(agentId)
    if (!result.success) addToast(result.error || t('workspace.openFailed'), 'error')
  }

  const confirmed = async () => {
    if (!asking) return
    const { what, name } = asking
    setBusy(true)
    try {
      const change = what === 'delete' ? window.electronAPI.deleteWorkspaceFile : window.electronAPI.resetWorkspaceFile
      const result = await change(name, agentId)
      if (!result.success) {
        addToast(result.error || t(what === 'delete' ? 'workspace.deleteFailed' : 'workspace.resetFailed'), 'error')
        return
      }
      if (what === 'reset') {
        addToast(t('workspace.resetDone'), 'success', 3000)
        await openFile(name)
      } else if (selected === name) closeFile()
      await refresh()
    } finally {
      setBusy(false)
      setAsking(null)
    }
  }

  const error = listError ?? file.error

  return (
    <Page
      bare
      title={t('nav.workspace')}
      subtitle={t('workspace.subtitle')}
      actions={
        <>
          <AgentSelect agents={agents} value={agentId} onChange={(id) => id !== agentId && askBeforeLosing(() => setAgentId(id))} />
          <IconButton icon={FolderOpen} label={t('workspace.openFolder')} onClick={openFolder} />
          <IconButton icon={RefreshCw} label={t('common.refresh')} onClick={refresh} />
          <Button icon={Plus} onClick={() => setCreating(true)}>{t('workspace.createTitle')}</Button>
        </>
      }
    >
      {files === null ? (
        <Loading className="h-full" />
      ) : files.length === 0 ? (
        <div className="space-y-4 px-8 pt-6">
          {error && <Notice tone="bad">{error}</Notice>}
          {!error && <Empty title={t('workspace.noFiles')} text={t('workspace.noFilesText')} />}
        </div>
      ) : (
        <div className="flex h-full">
          <ul aria-label={t('nav.workspace')} className="w-[236px] shrink-0 space-y-0.5 overflow-y-auto border-r p-3">
            {files.map(({ name, modified }) => (
              <li key={name} className={cn('flex items-center rounded-ctl transition-colors', selected === name ? 'bg-sea/15' : 'hover:bg-edge/15')}>
                <button
                  type="button"
                  aria-current={selected === name || undefined}
                  onClick={() => name !== selected && askBeforeLosing(() => void openFile(name))}
                  className="flex min-w-0 flex-1 items-start gap-2.5 rounded-ctl px-2.5 py-2 text-left"
                >
                  <FileText aria-hidden className={cn('mt-0.5 h-4 w-4 shrink-0', selected === name ? 'text-sea' : 'text-soft')} />
                  <span className="min-w-0">
                    <span className={cn('block truncate text-sm', selected === name ? 'font-semibold text-ink' : 'text-body')}>{label(name)}</span>
                    <span className="block text-xs text-soft">
                      {isUnused(name) ? t('workspace.unused') : new Date(modified).toLocaleDateString(i18n.language, { dateStyle: 'medium' })}
                    </span>
                  </span>
                </button>
                {!RESETTABLE_FILES.includes(name) && (
                  <IconButton
                    danger
                    icon={Trash2}
                    label={`${t('common.delete')}: ${label(name)}`}
                    tooltip={t('common.delete')}
                    className="mr-1"
                    onClick={() => setAsking({ what: 'delete', name })}
                  />
                )}
              </li>
            ))}
          </ul>

          <div className="flex min-w-0 flex-1 flex-col">
            {error && <Notice tone="bad" className="m-4 mb-0">{error}</Notice>}
            {selected ? (
              <>
                <div className="gutter shrink-0 space-y-3 overflow-hidden pb-3 pl-6 pr-8 pt-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <h2 className="text-lg">{label(selected)}</h2>
                        {label(selected) !== selected && <span className="text-xs text-soft">{selected}</span>}
                        {file.dirty && <Badge tone="warn">{t('workspace.unsaved')}</Badge>}
                      </div>
                      <p className="mt-0.5 text-sm text-soft">{hint(selected)}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {RESETTABLE_FILES.includes(selected) && (
                        <Button variant="quiet" icon={RotateCcw} disabled={file.busy} onClick={() => setAsking({ what: 'reset', name: selected })}>{t('workspace.reset')}</Button>
                      )}
                      <Button variant="primary" busy={file.busy} disabled={!file.dirty} onClick={() => save()}>{t('common.save')}</Button>
                    </div>
                  </div>
                  {file.conflict && <FileConflictNotice onLoadNewest={() => openFile(selected)} onKeepMine={() => save(true)} />}
                </div>
                <textarea
                  value={file.content}
                  onChange={(event) => file.setContent(event.target.value)}
                  aria-label={label(selected)}
                  spellCheck={false}
                  className="w-full flex-1 resize-none border-t bg-card px-6 py-4 font-mono text-sm leading-relaxed text-ink [tab-size:2] focus-visible:-outline-offset-2"
                />
              </>
            ) : (
              <p className="m-auto px-6 text-sm text-soft">{t('workspace.selectFile')}</p>
            )}
          </div>
        </div>
      )}

      {creating && (
        <NewFileDialog
          agentId={agentId}
          onClose={() => setCreating(false)}
          onCreated={async (name) => {
            setCreating(false)
            await refresh()
            askBeforeLosing(() => void openFile(name))
          }}
        />
      )}
      {asking && (
        <ConfirmDialog
          open
          title={t(asking.what === 'delete' ? 'memory.deleteTitle' : 'workspace.resetTitle', { name: label(asking.name) })}
          text={t(asking.what === 'delete' ? 'workspace.deleteConfirm' : 'workspace.resetConfirm')}
          confirm={t(asking.what === 'delete' ? 'common.delete' : 'workspace.reset')}
          busy={busy}
          onConfirm={() => void confirmed()}
          onClose={() => setAsking(null)}
        />
      )}
    </Page>
  )
}

function NewFileDialog({ agentId, onClose, onCreated }: { agentId: string; onClose: () => void; onCreated: (name: string) => void }) {
  const { t } = useTranslation()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const create = async (event: FormEvent) => {
    event.preventDefault()
    if (!typed.trim() || busy) return
    setBusy(true)
    const name = fileName(typed)
    const result = await window.electronAPI.createWorkspaceFile(name, agentId)
    setBusy(false)
    if (result.success) onCreated(name)
    else setError(result.error || t('workspace.createFailed'))
  }

  return (
    <Dialog
      open
      title={t('workspace.createTitle')}
      text={t('workspace.createDesc')}
      dismissable={!busy && !typed.trim()}
      onClose={onClose}
      actions={
        <>
          <Button disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" type="submit" form="new-file" busy={busy} disabled={!typed.trim()}>{t('common.create')}</Button>
        </>
      }
    >
      <form id="new-file" onSubmit={create}>
        <Field label={t('workspace.name')} hint={typed.trim() && t('workspace.savedAs', { name: fileName(typed) })} error={error}>
          <Input value={typed} placeholder={t('workspace.createPlaceholder')} onChange={(event) => setTyped(event.target.value)} />
        </Field>
      </form>
    </Dialog>
  )
}
