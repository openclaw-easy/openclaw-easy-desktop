import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { FileText, RefreshCw, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useToast } from '../../../contexts/ToastContext'
import { useAgentChoice } from '../../../hooks/useAgentChoice'
import { useWorkspaceFile } from '../../../hooks/useWorkspaceFile'
import { useGatewayRequest } from '../../../gateway/app-gateway'
import { errorMessage } from '../../../gateway/gateway-client'
import { dailyNote, sortMemory } from '../../../lib/memoryNotes'
import { Button, IconButton } from '../../ui/button'
import { ConfirmDialog, Dialog } from '../../ui/dialog'
import { SearchInput, Textarea } from '../../ui/field'
import { Notice } from '../../ui/notice'
import { Page, Row, Rows, Section } from '../../ui/page'
import { Empty, Loading } from '../../ui/states'
import { AgentSelect } from '../AgentSelect'
import { FileConflictNotice } from '../FileConflictNotice'
import { OfflineNote } from '../OfflineNote'

interface MemoryFile {
  name: string
  size: number
  modified: number
}

interface SearchResult {
  path: string
  snippet: string
}

export function MemorySection() {
  const { t, i18n } = useTranslation()
  const { addToast } = useToast()
  const request = useGatewayRequest()
  const { agents, agentId, setAgentId } = useAgentChoice()
  const [files, setFiles] = useState<MemoryFile[] | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [results, setResults] = useState<SearchResult[] | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const file = useWorkspaceFile(agentId)

  const date = (time: number | string, options: Intl.DateTimeFormatOptions) => new Date(time).toLocaleDateString(i18n.language, options)
  const label = (path: string): string => {
    if (path === 'USER.md') return t('workspace.aboutYou')
    if (path === 'MEMORY.md') return t('memory.longTerm')
    const daily = dailyNote(path)
    if (!daily) return path.replace(/^memory\//, '').replace(/\.md$/, '')
    return [date(`${daily.day}T12:00`, { dateStyle: 'full' }), daily.topic].filter(Boolean).join(', ')
  }

  const load = useCallback(async () => {
    const result = await window.electronAPI.listMemoryFiles(agentId)
    setFiles(sortMemory(result.files ?? []))
    setListError(result.success ? null : result.error || '')
  }, [agentId])

  useEffect(() => {
    setFiles(null)
    setResults(null)
    void load()
  }, [load])

  const search = async (event: FormEvent) => {
    event.preventDefault()
    if (!request || !query.trim()) {
      setResults(null)
      return
    }
    setSearching(true)
    try {
      const response = await request('memory.search', { agentId, query: query.trim(), maxResults: 20 })
      setResults(response?.results ?? [])
    } catch (error) {
      addToast(`${t('memory.searchFailed')}: ${errorMessage(error)}`, 'error')
    } finally {
      setSearching(false)
    }
  }

  const save = async (overwrite = false) => {
    if (!(await file.save(overwrite))) return
    addToast(t('memory.saved'), 'success', 3000)
    file.close()
    await load()
  }

  const remove = async () => {
    if (!removing) return
    setDeleting(true)
    try {
      const result = await window.electronAPI.deleteWorkspaceFile(removing, agentId)
      if (result.success) {
        addToast(t('memory.deleted'), 'success', 3000)
        setRemoving(null)
        setResults(null)
        await load()
      } else {
        addToast(`${t('memory.deleteFailed')}: ${result.error}`, 'error')
      }
    } finally {
      setDeleting(false)
    }
  }

  const readError = listError ?? (file.name === null ? file.error : null)

  return (
    <Page
      title={t('nav.memory')}
      subtitle={t('memory.subtitle')}
      actions={
        <>
          <AgentSelect agents={agents} value={agentId} onChange={setAgentId} />
          <IconButton icon={RefreshCw} label={t('common.refresh')} onClick={load} />
        </>
      }
    >
      {request ? (
        <form role="search" onSubmit={search} className="flex gap-2.5">
          <SearchInput
            className="flex-1"
            value={query}
            placeholder={t('memory.searchPlaceholder')}
            onChange={(event) => {
              setQuery(event.target.value)
              if (!event.target.value) setResults(null)
            }}
          />
          <Button type="submit" busy={searching} disabled={!query.trim()}>{t('common.search')}</Button>
        </form>
      ) : (
        <OfflineNote>{t('memory.searchOffline')}</OfflineNote>
      )}

      {results && (
        <Section title={t('memory.results')}>
          {results.length === 0 ? (
            <p className="text-sm">{t('memory.noResults')}</p>
          ) : (
            <Rows>
              {results.map((result, index) => (
                <li key={index} className="select-text px-5 py-3.5 text-sm">
                  <p className="text-soft">{label(result.path)}</p>
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-ink">{result.snippet}</p>
                </li>
              ))}
            </Rows>
          )}
        </Section>
      )}

      <Section title={t('memory.filesTitle')}>
        {readError !== null && <Notice tone="bad" title={t('memory.readFailed')}>{readError}</Notice>}
        {files === null ? (
          <Loading />
        ) : files.length === 0 ? (
          listError === null && <Empty title={t('memory.noFiles')} text={t('memory.noFilesText')} />
        ) : (
          <Rows>
            {files.map(({ name, modified }) => (
              <Row
                key={name}
                icon={FileText}
                title={label(name)}
                text={t('memory.changed', { date: date(modified, { dateStyle: 'medium' }) })}
                actions={
                  <>
                    <Button size="sm" aria-label={`${t('memory.open')}: ${label(name)}`} onClick={() => file.open(name)}>{t('memory.open')}</Button>
                    <IconButton danger icon={Trash2} label={`${t('common.delete')}: ${label(name)}`} tooltip={t('common.delete')} onClick={() => setRemoving(name)} />
                  </>
                }
              />
            ))}
          </Rows>
        )}
      </Section>

      <Dialog
        open={file.name !== null}
        width="lg"
        title={file.name && label(file.name)}
        dismissable={!file.dirty && !file.busy}
        onClose={file.close}
        actions={
          <>
            <Button onClick={file.close}>{t(file.dirty ? 'common.cancel' : 'common.close')}</Button>
            <Button variant="primary" busy={file.busy} disabled={!file.dirty} onClick={() => save()}>{t('common.save')}</Button>
          </>
        }
      >
        <div className="space-y-4">
          {file.conflict && <FileConflictNotice onLoadNewest={() => file.open(file.name!)} onKeepMine={() => save(true)} />}
          {file.error && <Notice tone="bad">{file.error}</Notice>}
          <Textarea
            value={file.content}
            onChange={(event) => file.setContent(event.target.value)}
            aria-label={file.name ? label(file.name) : undefined}
            className="h-[34vh] leading-relaxed"
          />
        </div>
      </Dialog>

      <ConfirmDialog
        open={removing !== null}
        title={t('memory.deleteTitle', { name: removing ? label(removing) : '' })}
        text={t('memory.deleteBody')}
        confirm={t('common.delete')}
        busy={deleting}
        onConfirm={() => void remove()}
        onClose={() => setRemoving(null)}
      />
    </Page>
  )
}
