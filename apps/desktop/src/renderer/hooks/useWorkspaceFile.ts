import { useCallback, useState } from 'react'
import { useUnsaved } from '../stores/unsavedStore'

interface OpenFile {
  name: string
  saved: string
  hash: string
}

/**
 * One open workspace file. The assistant writes these files too, so a save
 * only goes through when the file still is what was opened; otherwise
 * `conflict` is set and the person decides.
 */
export function useWorkspaceFile(agentId: string) {
  const [file, setFile] = useState<OpenFile | null>(null)
  const [content, setContent] = useState('')
  const [busy, setBusy] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const dirty = file !== null && content !== file.saved
  useUnsaved(dirty)

  const close = useCallback(() => {
    setFile(null)
    setContent('')
    setConflict(false)
    setError(null)
  }, [])

  const open = useCallback(async (name: string) => {
    setBusy(true)
    try {
      const result = await window.electronAPI.readWorkspaceFile(name, agentId)
      if (!result.success || result.content === undefined || !result.hash) {
        setError(result.error || name)
        return
      }
      setFile({ name, saved: result.content, hash: result.hash })
      setContent(result.content)
      setConflict(false)
      setError(null)
    } finally {
      setBusy(false)
    }
  }, [agentId])

  /** `overwrite` replaces whatever is there now. */
  const save = useCallback(async (overwrite = false): Promise<boolean> => {
    if (!file) return false
    setBusy(true)
    try {
      const base = overwrite
        ? (await window.electronAPI.readWorkspaceFile(file.name, agentId)).hash ?? null
        : file.hash
      const result = await window.electronAPI.writeWorkspaceFile(file.name, content, base, agentId)
      setConflict(!!result.conflict)
      setError(result.success || result.conflict ? null : result.error || file.name)
      if (!result.success || !result.hash) return false
      setFile({ name: file.name, saved: content, hash: result.hash })
      return true
    } finally {
      setBusy(false)
    }
  }, [file, content, agentId])

  return {
    name: file?.name ?? null,
    content,
    setContent,
    dirty,
    busy,
    conflict,
    error,
    open,
    save,
    close,
  }
}
